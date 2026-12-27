// Turns a run into the rows of the trace. Pure: the same run and time always
// give the same rows, which is what makes live, finished and replay agree.

import { outcomeOf } from './events.js';
import { linkChecks, urlsIn } from './link.js';
import * as say from './wording.js';

const MIN_SPAN_S = 4.5;
const HEADROOM = 1.05;
const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
const MAX_TICKS = 8;

// Lines the agent library prints for steps we already show.
const STEP_LINE = /^\s*\[(USER|TOOL|RESULT|AGENT)\]/;
const PLAN_LINE = /^\s*Planning:\s*/i;

// A live trace is rebuilt ten times a second, but the slow parts depend only
// on the events. Each new batch of events is a new array, so key on that.
const linkCache = new WeakMap();
function linksFor(events) {
  if (!linkCache.has(events)) linkCache.set(events, linkChecks(events));
  return linkCache.get(events);
}

// Anything the agent did or printed, which gives its kernel checks a context.
export function hasAgentSteps(run) {
  return run.events.some((e) => e.type === 'task' || e.type === 'call' || e.type === 'answer')
    || logLines(run).length > 0;
}

// Log lines worth showing. The daemon and the orchestrator can both report
// the same output, and the final answer is usually printed as well.
export function logLines(run) {
  const logs = run.events.filter((e) => e.type === 'log');
  const own = logs.some((e) => !e.fromDaemon);
  const answers = run.events.filter((e) => e.type === 'answer').map((e) => e.text);
  return logs.filter((e) => e.line.trim() !== ''
    && !(own && e.fromDaemon)
    && !STEP_LINE.test(e.line)
    && !answers.some((a) => a.includes(e.line.trim())));
}

function callTarget(args) {
  const [url] = urlsIn(args);
  if (url) return url.host;
  const first = Object.values(args).find((v) => typeof v === 'string' && v !== '');
  return first ?? '';
}

// Pair each call with its result: the next unused result from the same tool.
function pairResults(events) {
  const results = new Map();
  const waiting = [];
  for (const e of events) {
    if (e.type === 'call') waiting.push(e);
    else if (e.type === 'result') {
      const i = waiting.findIndex((c) => c.tool === e.tool);
      if (i !== -1) results.set(waiting.splice(i, 1)[0].id, e);
    }
  }
  return results;
}

// Pair each decision with the attempt it answers. Only some senders report
// attempts; the real daemon reports the decision alone.
function pairAttempts(events) {
  const began = new Map(); // decision id → attempt
  const waiting = [];
  for (const e of events) {
    if (e.type === 'attempt') waiting.push(e);
    else if (e.type === 'kernel' && e.pillar === 'net') {
      const i = waiting.findIndex((a) => a.ip === e.ip && a.port === e.port);
      if (i !== -1) began.set(e.id, waiting.splice(i, 1)[0]);
    }
  }
  return { began, pending: waiting };
}

// `now` is seconds since the run began, and is only used while it is running.
export function buildTrace(run, { now, open = new Set() } = {}) {
  const events = run.events.map((e, i) => [e, i])
    .sort(([a, i], [b, j]) => a.ts - b.ts || i - j).map(([e]) => e);
  const at = (e) => Math.max(0, e.ts - run.startTs);
  const running = run.status === 'running';
  const clock = running ? Math.max(now ?? 0, run.lastTs - run.startTs) : (run.endTs ?? run.lastTs) - run.startTs;

  const links = linksFor(run.events);
  const results = pairResults(events);
  const { began, pending } = pairAttempts(events);
  const shownLogs = new Set(logLines(run).map((e) => e.id));

  const checkRow = (e, call) => {
    const outcome = e.type === 'attempt' ? 'pending' : outcomeOf(e, run.mode);
    const from = e.type === 'attempt' ? e : began.get(e.id);
    const reason = outcome === 'pending' ? '' : say.reasonOf(e, outcome);
    const unlinked = !call && outcome !== 'allowed' && outcome !== 'recorded';
    return {
      kind: 'check',
      id: e.id,
      outcome,
      name: outcome === 'pending' ? (running ? 'Kernel checking' : 'No decision recorded') : say.kernelName(outcome),
      target: say.targetOf(e, run.policy),
      note: [reason, unlinked && 'No matching step'].filter(Boolean).join('. '),
      from: from ? at(from) : null,
      t: outcome === 'pending' ? clock : at(e),
      linked: !!call,
      event: e,
      call,
      begin: at(from || e),
    };
  };

  const checksByCall = new Map();
  const loose = [];
  for (const e of events) {
    if (e.type !== 'kernel' && !(e.type === 'attempt' && pending.includes(e))) continue;
    const call = links.get(e.id);
    const row = checkRow(e, call);
    if (call) checksByCall.set(call.id, [...(checksByCall.get(call.id) || []), row]);
    else loose.push(row);
  }

  // Groups keep a call and its checks together, then everything sorts by time.
  const groups = loose.map((row) => ({ t: row.begin, rows: [row] }));
  let logGroup = null;
  for (const e of events) {
    const t = at(e);
    const step = (row) => groups.push({ t, rows: [{ kind: 'step', id: e.id, t, note: '', event: e, ...row }] });
    if (e.type !== 'log' && e.type !== 'kernel' && e.type !== 'attempt') logGroup = null;
    if (e.type === 'task') step({ name: 'Received a task', note: e.text, tone: 'agent' });
    else if (e.type === 'answer') step({ name: 'Answered', note: e.text, tone: 'answer' });
    else if (e.type === 'log' && shownLogs.has(e.id)) {
      const plan = PLAN_LINE.test(e.line);
      if (logGroup && !plan && !logGroup.plan) {
        logGroup.lines.push(e.line);
        logGroup.note = `${say.plural(logGroup.lines.length, 'line')}: ${e.line.trim()}`;
      } else {
        step({ name: plan ? 'Planned the work' : 'Logged', note: e.line.replace(PLAN_LINE, '').trim(), tone: 'log', plan, lines: [e.line] });
        logGroup = groups.at(-1).rows[0];
      }
    } else if (e.type === 'call') {
      const checks = checksByCall.get(e.id) || [];
      groups.push({ t, rows: [callRow(e, checks), ...checks] });
    }
  }

  function callRow(e, checks) {
    const t = at(e);
    const result = results.get(e.id);
    const decided = checks.filter((c) => c.outcome !== 'pending');
    const stop = decided.find((c) => c.outcome === 'blocked');
    const gate = stop || decided.find((c) => c.outcome === 'allowed' || c.outcome === 'would-block');
    const end = result ? at(result) : clock;
    let note;
    if (stop) note = `stopped after ${say.duration(stop.t - t)}`;
    else if (result) {
      const took = say.duration(end - t);
      if (result.ok === false) note = `failed after ${took}`;
      else note = result.status ? `${took}, replied ${result.status}` : took;
    } else if (!running) note = 'no reply recorded';
    else if (checks.some((c) => c.outcome === 'pending')) note = 'waiting for the kernel';
    else note = gate ? 'waiting for a reply' : 'working';
    return {
      kind: 'call',
      id: e.id,
      name: e.tool,
      target: callTarget(e.args),
      note,
      t,
      gate: gate ? Math.max(gate.t, t) : null,
      end: stop ? Math.max(stop.t, t) : Math.max(end, gate ? gate.t : t),
      blocked: !!stop,
      event: e,
      result,
      checks,
    };
  }

  const ends = events.filter((e) => e.type === 'end');
  if (ends.length && !running) {
    const last = ends.at(-1);
    const crashed = run.status === 'crashed';
    groups.push({
      t: run.endTs - run.startTs,
      last: true,
      rows: [{
        kind: 'step', id: last.id, t: run.endTs - run.startTs,
        name: crashed ? 'Crashed' : 'Finished',
        target: run.exitCode === undefined ? '' : `exit ${run.exitCode}`,
        note: crashed ? run.crashReason : '', tone: crashed ? 'crash' : 'log', event: last,
      }],
    });
  }

  groups.sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || a.t - b.t);
  const rows = fold(groups.flatMap((g) => g.rows), open, run.dropped);

  return { rows, clock, span: axisSpan(clock, running), hasSteps: hasAgentSteps(run) };
}

// Allowed checks that belong to no step are background noise in a real run.
function fold(rows, open, dropped) {
  const out = [];
  let group = [];
  let lastFold = null;
  const flush = () => {
    if (group.length < 2) out.push(...group);
    else {
      const id = `fold-${group[0].id}`;
      const row = {
        kind: 'fold', id, checks: group, count: group.length, open: open.has(id),
        from: group[0].t, t: group.at(-1).t,
        onlyAllowed: group.every((r) => r.outcome === 'allowed'),
      };
      out.push(row);
      lastFold = row;
      if (row.open) out.push(...group);
    }
    group = [];
  };
  for (const row of rows) {
    const quiet = row.kind === 'check' && !row.linked && (row.outcome === 'allowed' || row.outcome === 'recorded');
    if (quiet) group.push(row);
    else { flush(); out.push(row); }
  }
  flush();
  if (lastFold && dropped) { lastFold.count += dropped; lastFold.dropped = dropped; }
  for (const row of out) {
    if (row.kind !== 'fold') continue;
    row.name = row.onlyAllowed
      ? `${row.count} other checks allowed` : `${row.count} other checks, none blocked`;
    row.note = '';
  }
  return out;
}

// While running, the axis grows in steps so the picture isn't always moving.
export function axisSpan(clock, running) {
  if (!running) return Math.max(MIN_SPAN_S, clock * HEADROOM);
  let span = MIN_SPAN_S;
  while (clock > span * 0.97) span *= 1.5;
  return span;
}

export function ticks(span) {
  const step = TICK_STEPS.find((s) => span / s <= MAX_TICKS) ?? Math.ceil(span / MAX_TICKS / 3600) * 3600;
  const out = [];
  for (let i = 0; i * step < span; i++) out.push(Number((i * step).toFixed(3)));
  return out;
}

export function tickLabel(t) {
  if (t < 60 || t % 60) return t < 60 ? `${t} s` : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
  return `${t / 60} min`;
}

// What to select when a run ends: the first block (or would-be block), or
// the last step.
export function defaultRow(rows) {
  const pick = rows.find((r) => r.outcome === 'blocked') || rows.find((r) => r.outcome === 'would-block')
    || rows.findLast((r) => r.kind !== 'fold') || rows.at(-1);
  return pick?.id ?? null;
}

// Everything a row shows, as one sentence for screen readers.
export function rowLabel(row) {
  const time = `at ${(row.t).toFixed(1)} seconds`;
  return [[row.name, row.target].filter(Boolean).join(' '), row.note, time].filter(Boolean).join(', ');
}
