// Groups events into runs. A run is one launch of one agent.

import { normalise } from './events.js';

// Late events from the same launch still belong to it.
const NAME_GRACE_S = 2;
const SESSION_GRACE_S = 30;
// A Python agent opens hundreds of files. Beyond this many quiet checks we
// keep only a count. Blocks are always kept.
const MAX_QUIET = 2000;
const MAX_RUNS = 50;

export const FILE_FORMAT = 'cerberus-run';

const isQuiet = (e) => e.type === 'kernel' && e.pillar !== 'net' && e.verdict !== 'deny';

export class RunBook {
  constructor() {
    this.runs = new Map(); // id → run
    this.byKey = new Map(); // agent_id, session_id or agent name → run id
    this.nextEventId = 1;
    this.cache = new Map(); // id → { version, view }
  }

  // Returns the run the event was added to, or null if it was ignored.
  add(raw, receivedAt = 0) {
    const event = normalise(raw);
    if (!event) return null;
    if (event.type === 'summary') return this.#addSummary(event);
    return this.#append(this.#runFor(event), event, receivedAt);
  }

  #append(run, event, receivedAt) {
    event.id = this.nextEventId++;
    run.version += 1;
    run.lastTs = Math.max(run.lastTs, event.ts);
    run.startTs = Math.min(run.startTs, event.ts);
    run.receivedAt = receivedAt;

    if (isQuiet(event) && ++run.quiet > MAX_QUIET) {
      run.dropped += 1;
      return run;
    }
    run.events.push(event);

    // More events after a lost connection: the run goes on, with a hole in it.
    if (run.status === 'incomplete') {
      run.status = 'running';
      run.lostTs = null;
    }

    if (event.type === 'start') {
      if (event.launchMode && run.launchMode !== 'daemon') run.launchMode = event.launchMode;
      if (event.mode) run.mode = event.mode;
      // The relay's snapshot names the policy, so it wins over a bare host list.
      if (event.policy && (event.policy.name || !run.policy)) run.policy = event.policy;
    } else if (event.type === 'end') {
      // The agent says how it thinks it ended; the daemon saw the process exit.
      const better = run.status === 'running' || event.fromDaemon;
      if (better) {
        run.status = event.crashed ? 'crashed' : 'finished';
        if (event.exitCode !== undefined) run.exitCode = event.exitCode;
      }
      if (event.crashed && event.reason && event.reason !== 'crashed') run.crashReason = event.reason;
      run.endTs = Math.max(run.endTs ?? event.ts, event.ts);
    } else if (event.type === 'task' && !run.task) {
      run.task = event.text;
    }
    return run;
  }

  #addSummary(event) {
    const key = event.agentId || event.sessionId || event.agent;
    const run = this.runs.get(this.byKey.get(key));
    if (!run || !event.text) return null;
    run.summary = event.text;
    run.summaryEvent = event.raw;
    run.version += 1;
    return run;
  }

  #runFor(event) {
    // The daemon never reuses an agent id, so this is always the right run.
    if (event.agentId) return this.#open(event.agentId, event.agentId, event);

    if (event.sessionId) {
      const run = this.runs.get(this.byKey.get(event.sessionId));
      if (run && !(run.endTs !== null && event.ts > run.endTs + SESSION_GRACE_S)) return run;
      const id = this.runs.has(event.sessionId) ? `${event.sessionId}-${stamp(event.ts)}` : event.sessionId;
      this.byKey.delete(event.sessionId);
      return this.#open(event.sessionId, id, event);
    }

    // No id at all. Join a sandboxed run of the same name if exactly one is
    // going, otherwise split by name at each start and end.
    const sandboxed = [...this.runs.values()]
      .filter((r) => r.agentId && r.agent === event.agent && r.status === 'running');
    if (sandboxed.length === 1) return sandboxed[0];

    const key = `name:${event.agent}`;
    const run = this.runs.get(this.byKey.get(key));
    const over = run && (
      (run.endTs !== null && event.ts > run.endTs + NAME_GRACE_S)
      || (event.type === 'start' && run.events.some((e) => e.type !== 'start'))
    );
    if (run && !over) return run;
    this.byKey.delete(key);
    return this.#open(key, `${slug(event.agent)}-${stamp(event.ts)}`, event);
  }

  #open(key, id, event) {
    const known = this.runs.get(this.byKey.get(key));
    if (known) return known;
    const run = {
      id,
      agent: event.agent,
      agentId: event.agentId,
      events: [],
      status: 'running',
      startTs: event.ts,
      lastTs: event.ts,
      endTs: null,
      lostTs: null,
      gap: false,
      receivedAt: 0,
      exitCode: undefined,
      crashReason: '',
      launchMode: null,
      mode: null,
      policy: null,
      task: '',
      summary: '',
      summaryEvent: null,
      quiet: 0,
      dropped: 0,
      source: 'live',
      recordedAt: null,
      version: 0,
    };
    this.runs.set(id, run);
    this.byKey.set(key, id);
    if (this.runs.size > MAX_RUNS) this.remove(this.runs.keys().next().value);
    return run;
  }

  remove(id) {
    this.runs.delete(id);
    this.cache.delete(id);
    for (const [key, value] of this.byKey) if (value === id) this.byKey.delete(key);
  }

  // The relay went away: whatever happens next in these runs is missing.
  markLost() {
    for (const run of this.runs.values()) {
      if (run.status !== 'running') continue;
      run.status = 'incomplete';
      run.gap = true;
      run.lostTs = run.lastTs;
      run.version += 1;
    }
  }

  // Add a run from a file or from browser storage. Returns the run.
  load(saved, { id, source } = {}) {
    const checked = checkFile(saved);
    const runId = id || saved.id || `import-${stamp(Date.now() / 1000)}`;
    if (this.runs.has(runId)) return this.runs.get(runId);
    // Build it alone, so its ids can't join it to a run already on screen.
    const solo = new RunBook();
    solo.nextEventId = this.nextEventId;
    const key = 'loaded';
    let run = null;
    for (const raw of checked) {
      const event = normalise(raw);
      if (!event) continue;
      if (event.type === 'summary') {
        if (run) { run.summary = event.text; run.summaryEvent = raw; }
        continue;
      }
      run = run || solo.#open(key, runId, event);
      solo.#append(run, event, 0);
    }
    if (!run) throw new Error('This file has no events Cerberus can show.');
    this.nextEventId = solo.nextEventId;
    // A sender that reports only kernel checks never says it has finished.
    if (run.status === 'running' && run.events.some((e) => e.type !== 'kernel' && e.type !== 'attempt')) {
      run.status = 'incomplete';
      run.lostTs = run.lastTs;
      run.gap = true;
    }
    run.gap = run.gap || !!saved.gap;
    run.dropped = Number(saved.dropped) || run.dropped;
    // A scripted run stays scripted, however it got here.
    run.source = saved.source === 'scripted' ? 'scripted' : source || saved.source || 'live';
    run.recordedAt = saved.recorded_at || null;
    this.runs.set(runId, run);
    // Runs restored from storage may still be going.
    if (source !== 'import') {
      const first = run.events[0];
      const liveKey = first.agentId || first.sessionId;
      if (liveKey && !this.byKey.has(liveKey)) this.byKey.set(liveKey, runId);
    }
    return run;
  }

  // Immutable views for React, newest run first. Unchanged runs keep their
  // identity, so memoised work is reused.
  list() {
    return [...this.runs.values()]
      .map((run) => {
        const hit = this.cache.get(run.id);
        if (hit && hit.version === run.version) return hit.view;
        const view = { ...run, events: run.events.slice() };
        this.cache.set(run.id, { version: run.version, view });
        return view;
      })
      .sort((a, b) => b.startTs - a.startTs);
  }
}

// What "Save run" writes: the raw events, exactly as they arrived.
export function toFile(run) {
  const events = run.events.map((e) => e.raw);
  if (run.summaryEvent) events.push(run.summaryEvent);
  return {
    format: FILE_FORMAT,
    version: 1,
    id: run.id,
    source: run.source === 'scripted' ? 'scripted' : 'recorded',
    recorded_at: run.recordedAt || (run.source === 'scripted' ? null : new Date(run.startTs * 1000).toISOString()),
    gap: run.gap,
    dropped: run.dropped,
    events,
  };
}

function checkFile(saved) {
  if (!saved || saved.format !== FILE_FORMAT || !Array.isArray(saved.events)) {
    throw new Error("This isn't a Cerberus run. Choose a file made with Save run.");
  }
  if (saved.version !== 1) throw new Error('This run was saved by a newer version of Cerberus.');
  return saved.events;
}

const stamp = (ts) => Math.round(ts * 1000).toString(36);
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'run';
