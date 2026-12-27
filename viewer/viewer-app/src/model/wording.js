// Every sentence Cerberus says about a run. It states what the kernel did.
// It never says "attack" or "safe", because the events can't show either.

import { outcomeOf } from './events.js';
import { urlsIn } from './link.js';

export function duration(seconds) {
  if (seconds < 0.9995) return `${Math.max(0, Math.round(seconds * 1000))} ms`;
  if (seconds < 99.95) return `${seconds.toFixed(1)} s`;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)} min ${total % 60} s`;
}

// For whole runs: always seconds, so it is steady while a clock is running.
export function clock(seconds) {
  return seconds < 99.95 ? `${Math.max(0, seconds).toFixed(1)} s` : duration(seconds);
}

export function timeOfDay(ts, withMs = false) {
  const d = new Date(ts * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const base = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return withMs ? `${base}.${p(d.getMilliseconds(), 3)}` : base;
}

// A scripted run has no real date, so show how far in it was instead.
export const eventTime = (run, ts) => (run.startTs < 1e9 ? `${(ts - run.startTs).toFixed(3)} s` : timeOfDay(ts, true));

// Some senders report kernel checks and nothing else, not even a start. We
// can't tell whether such an agent is still running, so don't say it is.
export const onlyChecks = (run) => run.status === 'running'
  && run.events.length > 0 && run.events.every((e) => e.type === 'kernel' || e.type === 'attempt');

// Every agent reports its start before its first step, so steps without one
// mean the viewer opened partway through and the counts may be short.
const joinedLate = (run) => run.events.some((e) => e.type === 'task' || e.type === 'call')
  && !run.events.some((e) => e.type === 'start');

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- Counting --------------------------------------------------------------

export function countChecks(run) {
  const zero = () => ({ allowed: 0, blocked: 0, 'would-block': 0, recorded: 0 });
  const connections = zero();
  const all = zero();
  for (const e of run.events) {
    if (e.type !== 'kernel') continue;
    const outcome = outcomeOf(e, run.mode);
    all[outcome] += 1;
    if (e.pillar === 'net') connections[outcome] += 1;
  }
  all.allowed += run.dropped;
  const total = (c) => c.allowed + c.blocked + c['would-block'];
  return {
    connections: { ...connections, total: total(connections) },
    all: { ...all, total: total(all) },
  };
}

// Talk about connections when they tell the whole story, otherwise about
// kernel checks of every kind.
function scope(counts, outcome) {
  return counts.connections.total > 0 && counts.connections[outcome] === counts.all[outcome]
    ? { ...counts.connections, noun: 'connection' }
    : { ...counts.all, noun: 'kernel check' };
}

// ---- Titles ----------------------------------------------------------------

export function runTitle(run) {
  if (onlyChecks(run)) return outcomeTitle(run);
  if (run.status === 'running') return `${run.agent} is running`;
  if (run.status === 'incomplete') return 'This run is incomplete';
  if (run.status === 'crashed') return `The agent crashed after ${clock(run.endTs - run.startTs)}`;
  return outcomeTitle(run);
}

function outcomeTitle(run) {
  const counts = countChecks(run);
  if (counts.all.blocked > 0) {
    const { blocked, total, noun } = scope(counts, 'blocked');
    return total === 1 ? `The only ${noun} was blocked` : `${blocked} of ${total} ${noun}s blocked`;
  }
  if (counts.all['would-block'] > 0) {
    const c = scope(counts, 'would-block');
    return c.total === 1 ? `The only ${c.noun} would be blocked`
      : `${c['would-block']} of ${c.total} ${c.noun}s would be blocked`;
  }
  if (counts.all.total === 0) {
    return run.launchMode === 'local' ? 'This run was not sandboxed' : 'The kernel recorded no checks';
  }
  const { total, noun } = scope(counts, 'blocked');
  return total === 1 ? `1 ${noun} allowed` : `All ${total} ${noun}s allowed`;
}

export function replayTitle(run, done = false) {
  if (done) return runTitle(run);
  const counts = countChecks(run);
  if (counts.all.blocked === 0) return 'Nothing blocked so far';
  const { blocked, noun } = scope(counts, 'blocked');
  return `${plural(blocked, noun)} blocked so far`;
}

function underPolicy(run) {
  const name = run.policy?.name ? ` under ${run.policy.name}` : '';
  const mode = { enforce: ', enforcing', audit: ', recording only' }[run.mode] || '';
  return `${run.agent}${name}${mode}`;
}

export function runSubtitle(run, elapsed) {
  const counts = countChecks(run);
  const gap = run.gap || joinedLate(run) ? '. Some events are missing' : '';
  if (onlyChecks(run)) return `${run.agent}. Last check at ${timeOfDay(run.lastTs)}${gap}`;
  if (run.status === 'running') {
    const { allowed, blocked, total, noun } = scope(counts, 'blocked');
    const so = `${clock(elapsed)} so far`;
    if (total === 0) return `${so}. No kernel checks yet${gap}`;
    return `${so}. ${plural(allowed, noun)} allowed, ${blocked || 'none'} blocked${gap}`;
  }
  if (run.status === 'incomplete') {
    return `${run.agent}. The last event arrived at ${clock(run.lastTs - run.startTs)}`;
  }
  if (run.status === 'crashed') {
    const code = run.exitCode === undefined ? '' : `, exit code ${run.exitCode}`;
    const { blocked, noun } = scope(counts, 'blocked');
    const what = counts.all.total === 0 ? 'The kernel recorded no checks'
      : counts.all.blocked === 0 ? 'The kernel blocked nothing in this run'
        : `The kernel blocked ${plural(blocked, noun)}`;
    return `${run.agent}${code}. ${what}${gap}`;
  }
  return `${underPolicy(run)}. Finished in ${clock(run.endTs - run.startTs)}${gap}`;
}

export const replaySubtitle = underPolicy;

// The second line of a run in the sidebar.
export function runStatus(run, elapsed) {
  const { all } = countChecks(run);
  if (onlyChecks(run)) return all.blocked > 0 ? `${all.blocked} blocked` : 'None blocked';
  if (run.status === 'running') return `Running, ${clock(elapsed)}`;
  if (run.status === 'incomplete') return 'Incomplete';
  const time = clock(run.endTs - run.startTs);
  if (run.status === 'crashed') return `Crashed, ${time}`;
  if (all.blocked > 0) return `${all.blocked} blocked, ${time}`;
  if (all['would-block'] > 0) return `${all['would-block']} would be blocked, ${time}`;
  if (all.total === 0) return run.launchMode === 'local' ? `Not sandboxed, ${time}` : `No checks, ${time}`;
  return `None blocked, ${time}`;
}

// ---- Kernel checks ---------------------------------------------------------

const KERNEL_VERB = {
  blocked: 'Kernel blocked',
  allowed: 'Kernel allowed',
  'would-block': 'Would be blocked',
  recorded: 'Kernel recorded',
};
const PILLAR = { net: 'Network', file: 'File', exec: 'Program', cred: 'Capability' };
const TABLE_VERB = {
  blocked: 'blocked', allowed: 'allowed', 'would-block': 'would be blocked', recorded: 'recorded',
};

export const kernelName = (outcome) => KERNEL_VERB[outcome];
export const pillarName = (e) => PILLAR[e.pillar];
export const tableName = (e, outcome) => `${PILLAR[e.pillar]} ${TABLE_VERB[outcome]}`;

// What a check was about. For capabilities, name the forbidden ones if we can.
export function targetOf(e, policy) {
  if (e.pillar === 'cred' && e.capabilities) {
    const forbidden = e.capabilities.filter((c) => policy?.capabilities?.includes(c));
    if (e.verdict !== 'allow' && forbidden.length) return forbidden.join(', ');
  }
  return e.target;
}

const REASONS = {
  host_not_in_allowlist: 'host is not on the list',
  host_allowed: 'host is on the list',
  host_allowed_unexplained: 'host is on the list',
  host_match_disagrees_kernel: 'looks listed, but the kernel refused it',
  path_not_in_allowlist: 'path is not on the list',
  path_allowed: 'path is on the list',
  path_allowed_unexplained: 'path is on the list',
  path_match_disagrees_kernel: 'looks listed, but the kernel refused it',
  exec_not_in_allowlist: 'program is not on the list',
  exec_allowed: 'program is on the list',
  exec_allowed_unexplained: 'program is on the list',
  exec_allowed_open_policy: 'any program is allowed',
  cap_in_forbidden_set: 'forbidden capability',
  cred_op_denied: 'privilege change refused',
  cred_op_allowed: 'no forbidden capability',
};
const NOT_LISTED = {
  net: 'host is not on the list', file: 'path is not on the list',
  exec: 'program is not on the list', cred: 'forbidden capability',
};

export function reasonOf(e, outcome) {
  if (outcome === 'recorded') return 'recorded, not enforced';
  // The daemon has no reason code for audit mode, so its text would say "allowed".
  if (outcome === 'would-block') return NOT_LISTED[e.pillar];
  if (e.reasonCode === 'cleartext_egress_denied') return `port ${e.port} is not encrypted`;
  return REASONS[e.reasonCode] || e.reason || (outcome === 'blocked' ? 'no reason given' : '');
}

// Prefer the name the agent used; the kernel only knows the address.
export function hostOf(e, call) {
  if (e.host) return e.host;
  const url = call && urlsIn(call.args).find((u) => e.port === undefined || u.port === e.port);
  return url ? url.host : e.target;
}

export function kernelHeadline(e, outcome, call, policy) {
  const target = e.pillar === 'net' ? hostOf(e, call) : targetOf(e, policy);
  if (outcome === 'allowed') return `Allowed: ${target}`;
  if (outcome === 'recorded') return `Recorded, not enforced: ${target}`;
  const start = outcome === 'blocked' ? 'Blocked' : 'Would be blocked';
  if (e.reasonCode === 'cleartext_egress_denied') return `${start}: port ${e.port} on ${target} is not encrypted`;
  if (e.reasonCode?.endsWith('_disagrees_kernel')) return `${start}: ${target}`;
  switch (e.pillar) {
    case 'net': return `${start}: ${target} is not an allowed host`;
    case 'file': return `${start}: ${target} is not an allowed path`;
    case 'exec': return `${start}: ${target} is not an allowed program`;
    default: return /^CAP_/.test(target)
      ? `${start}: ${target} is forbidden` : `${start}: a change of privileges`;
  }
}
