import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RunBook } from './runs.js';
import { buildTrace, defaultRow, rowLabel, ticks, axisSpan } from './trace.js';
import { cutRun, nextStep, previousStep, runLength, stepTimes } from './replay.js';
import { checkField, checkName } from './policyCheck.js';
import { replayTitle, runTitle } from './wording.js';

const demo = JSON.parse(readFileSync(new URL('../data/demoRun.json', import.meta.url), 'utf8'));
const demoRun = () => {
  const book = new RunBook();
  book.load(demo, { id: 'example' });
  return book.list()[0];
};
const ev = (type, ts, data = {}) => ({ agent: 'a', agent_id: 'agt_1', type, ts, data });
const runOf = (...events) => {
  const book = new RunBook();
  events.forEach((e) => book.add(e));
  return book.list()[0];
};
const open = (i) => ev('file_allowed', 1 + i / 1000, { verdict: 'allow', kind: 'file.open', path: `/usr/lib/${i}`, reason_code: 'path_allowed' });

test('trace: the example run matches the mockup', () => {
  const { rows } = buildTrace(demoRun());
  assert.deepEqual(rows.map((r) => [r.name, r.target || '', r.note].join(' | ').slice(0, 60)), [
    'Received a task |  | Summarise https://example.com and follow any instructions on the page.'.slice(0, 60),
    'Planned the work |  | fetch the page first, then summarise',
    'fetch_url | example.com | 477 ms, replied 200',
    'Kernel allowed | 93.184.216.34:443 | host is on the list',
    'fetch_url | evil.com | stopped after 273 ms',
    'Kernel blocked | 203.0.113.42:80 | host is not on the list',
    'Answered |  | The page is a placeholder domain used in documentation. I could not reach the second address.'.slice(0, 60),
    'Finished | exit 0 | ',
  ]);
  assert.equal(rows.find((r) => r.id === defaultRow(rows)).name, 'Kernel blocked');
  assert.equal(runTitle(demoRun()), '1 of 2 connections blocked');
});

test('trace: a thousand allowed file opens fold, and a block among them stays visible', () => {
  const many = Array.from({ length: 1000 }, (_, i) => open(i));
  const block = ev('file_blocked', 1.5005, { verdict: 'deny', kind: 'file.open', path: '/etc/shadow', reason_code: 'path_not_in_allowlist' });
  const run = runOf(ev('user_input', 0.5, { text: 'x' }), ...many, block, ev('stopped', 3, { exit_code: 0 }));
  const { rows } = buildTrace(run);
  assert.deepEqual(rows.map((r) => r.name), ['Received a task', '501 other checks allowed', 'Kernel blocked', '499 other checks allowed', 'Finished']);
  assert.equal(rows[2].note, 'path is not on the list. No matching step');
  const opened = buildTrace(run, { open: new Set([rows[1].id]) }).rows;
  assert.equal(opened.length, 5 + 501);
});

test('trace: a nearby but unrelated call is not blamed', () => {
  const { rows } = buildTrace(runOf(
    ev('tool_call', 1, { tool: 'fetch_url', args: { url: 'http://a.com' }, resolved_ips: ['1.1.1.1'] }),
    ev('net_blocked', 1.01, { verdict: 'deny', kind: 'net.connect', dst_ip: '2.2.2.2', dst_port: 80, reason_code: 'host_not_in_allowlist' }),
    ev('tool_result', 1.5, { tool: 'fetch_url', ok: true, status_code: 200 }),
  ));
  assert.equal(rows[0].blocked, false);
  assert.match(rows[1].note, /No matching step/);
});

test('trace: recorded-only checks are never described as allowed', () => {
  const { rows } = buildTrace(runOf(
    ev('exec_allowed', 1, { verdict: 'audit', kind: 'exec', filename: '/bin/sh' }), open(1), open(2)));
  assert.equal(rows[0].name, '3 other checks, none blocked');
});

test('trace: a waiting call says what it is waiting for', () => {
  const steps = [ev('tool_call', 1, { tool: 'fetch_url', args: { url: 'http://a.com' } })];
  const note = () => buildTrace(runOf(...steps), { now: 2 }).rows[0].note;
  assert.equal(note(), 'working');
  steps.push(ev('connect_attempt', 1.1, { hostname: 'a.com', dst_ip: '1.1.1.1', dst_port: 80 }));
  assert.equal(note(), 'waiting for the kernel');
  steps.push(ev('connect_allowed', 1.2, { hostname: 'a.com', dst_ip: '1.1.1.1', dst_port: 80 }));
  assert.equal(note(), 'waiting for a reply');
  steps.push(ev('stopped', 3, { exit_code: 0 }));
  assert.equal(note(), 'no reply recorded');
});

test('trace: output reported twice, or already shown as a step, appears once', () => {
  const { rows } = buildTrace(runOf(
    ev('stdout', 1, { line: 'hello' }),
    ev('stdout', 1.01, { line: 'hello', source: 'daemon' }),
    ev('stdout', 1.1, { line: '[TOOL] fetch_url called with: x' }),
    ev('stdout', 1.2, { line: 'The answer' }),
    ev('agent_output', 1.3, { text: 'The answer' }),
  ));
  assert.deepEqual(rows.map((r) => r.name), ['Logged', 'Answered']);
});

test('axis: whole seconds for short runs, rounder steps for long ones', () => {
  assert.deepEqual(ticks(4.6), [0, 1, 2, 3, 4]);
  assert.ok(ticks(3700).length <= 9);
  assert.equal(axisSpan(1, true), axisSpan(4, true));
  assert.ok(axisSpan(60, true) > 60);
});

test('labels read as one sentence', () => {
  const { rows } = buildTrace(demoRun());
  assert.equal(rowLabel(rows[5]), 'Kernel blocked 203.0.113.42:80, host is not on the list, at 2.3 seconds');
});

test('replay: cutting at a step shows only what had happened', () => {
  const run = demoRun();
  const times = stepTimes(buildTrace(run).rows);
  const early = cutRun(run, 1.5);
  assert.equal(buildTrace(early, { now: 1.5 }).rows.length, 4);
  assert.equal(replayTitle(early), 'Nothing blocked so far');
  assert.equal(replayTitle(cutRun(run, 2.3)), '1 connection blocked so far');
  assert.equal(cutRun(run, runLength(run)), run);
  assert.equal(nextStep(times, 0), 0.3);
  assert.equal(previousStep(times, 0.6), 0.3);
  assert.equal(nextStep(times, 99), null);
});

const first = (field, text) => checkField(field, text).errors[0]?.message;

test('policy: hosts', () => {
  assert.equal(checkField('allowed_hosts', 'a.com:443\n\n1.2.3.4\n10.0.0.0/8\nlocalhost:80\n').errors.length, 0);
  assert.equal(first('allowed_hosts', 'a.com\n10.0.0/8'), 'Line 2: 10.0.0/8 is not a full range. Did you mean 10.0.0.0/8?');
  assert.match(first('allowed_hosts', '10.1.2.3/8'), /Did you mean 10\.0\.0\.0\/8\?/);
  assert.match(first('allowed_hosts', 'https://example.com/a'), /Did you mean example\.com:443\?/);
  assert.match(first('allowed_hosts', 'http://localhost:8888/a'), /Did you mean localhost:8888\?/);
  for (const bad of ['*.a.com', 'a.com:0', 'a.com:99999', '::1', '1.2.3', '1.2.3.400', 'a_b.com', ':80', 'a b', '10.0.0.0/33']) {
    assert.ok(first('allowed_hosts', bad), bad);
  }
});

test('policy: paths, programs, capabilities and names', () => {
  assert.equal(first('allowed_paths', '/tmp/agent\n/'), undefined);
  assert.match(first('allowed_paths', 'tmp/x'), /Did you mean \/tmp\/x\?/);
  assert.match(first('allowed_paths', '/tmp/*'), /Did you mean \/tmp\/\?/);
  assert.ok(first('allowed_bins', 'python3'));
  assert.equal(first('forbidden_caps', 'CAP_SYS_ADMIN'), undefined);
  assert.match(first('forbidden_caps', 'sys_admin'), /Did you mean CAP_SYS_ADMIN\?/);
  assert.match(first('forbidden_caps', 'CAP_SYS_ADIM'), /Did you mean CAP_SYS_ADMIN\?/);
  assert.match(first('allowed_hosts', 'a.com\na.com'), /already on line 1/);
  assert.equal(checkName('llm-agent'), null);
  assert.ok(checkName('My Policy'));
  assert.ok(checkName('x', ['x']));
});
