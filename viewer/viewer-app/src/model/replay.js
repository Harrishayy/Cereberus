// Replaying a saved run: cut its events off at a moment and show the rest as
// if it were live. Nothing here starts an agent.

export const runLength = (run) => (run.endTs ?? run.lastTs) - run.startTs;

// The run as it looked `t` seconds in.
export function cutRun(run, t) {
  if (t >= runLength(run)) return run;
  const limit = run.startTs + t + 1e-6;
  const kept = run.events.filter((e) => e.ts <= limit);
  return {
    ...run,
    events: kept,
    status: 'running',
    endTs: null,
    dropped: 0,
    lastTs: kept.reduce((max, e) => Math.max(max, e.ts), run.startTs),
  };
}

// The moments Previous and Next jump between: every row's first appearance.
export function stepTimes(rows) {
  const times = rows.filter((r) => r.kind !== 'fold').map((r) => r.t);
  return [...new Set(times)].sort((a, b) => a - b);
}

const NEAR = 1e-3;
export const nextStep = (times, t) => times.find((s) => s > t + NEAR) ?? null;
export const previousStep = (times, t) => times.findLast((s) => s < t - NEAR) ?? 0;
