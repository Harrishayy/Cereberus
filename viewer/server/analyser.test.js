// Run with: node --test viewer/server/analyser.test.js

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnalyser } = require('./analyser');

// Collect timers so each test decides when they fire.
function harness(summarise = async (events) => `${events.length} events`) {
  const timers = new Map();
  const sent = [];
  let next = 1;
  const analyser = createAnalyser(summarise, (raw) => sent.push(JSON.parse(raw)), {
    setTimer: (fn) => { timers.set(next, fn); return next++; },
    clearTimer: (id) => timers.delete(id),
  });
  const flush = async () => {
    const due = [...timers.values()];
    timers.clear();
    for (const fn of due) await fn();
  };
  return { analyser, sent, timers, flush };
}

test('each run is summarised on its own and tagged with its id', async () => {
  const seen = [];
  const { analyser, sent, flush } = harness(async (events) => { seen.push(events.map((e) => e.agent_id)); return 'ok'; });
  analyser.observe({ type: 'net_blocked', agent: 'a', agent_id: 'agt_1' });
  analyser.observe({ type: 'net_blocked', agent: 'a', agent_id: 'agt_2' });
  await flush();
  assert.deepEqual(seen, [['agt_1'], ['agt_2']]);
  assert.deepEqual(sent.map((e) => e.agent_id), ['agt_1', 'agt_2']);
  assert.equal(sent[0].type, 'security_analysis');
  assert.deepEqual(sent[0].data, { summary: 'ok' });
});

test('a run with no block is summarised once, when it ends', async () => {
  const { analyser, sent, timers, flush } = harness();
  analyser.observe({ type: 'net_allowed', agent: 'a', agent_id: 'x' });
  assert.equal(timers.size, 0);
  analyser.observe({ type: 'stopped', agent: 'a', agent_id: 'x' });
  await flush();
  analyser.observe({ type: 'stopped', agent: 'a', agent_id: 'x' });
  await flush();
  assert.equal(sent.length, 1);
});

test('allowed file checks do not reach the model', async () => {
  const { analyser, sent, flush } = harness();
  for (let i = 0; i < 500; i++) analyser.observe({ type: 'file_allowed', agent: 'a', agent_id: 'x' });
  analyser.observe({ type: 'net_blocked', agent: 'a', agent_id: 'x' });
  await flush();
  assert.equal(sent[0].data.summary, '1 events');
});

test('a failed request sends nothing', async () => {
  const { analyser, sent, flush } = harness(async () => { throw new Error('offline'); });
  analyser.observe({ type: 'net_blocked', agent: 'a' });
  await flush();
  assert.deepEqual(sent, []);
});
