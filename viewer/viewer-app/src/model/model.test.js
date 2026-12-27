// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, outcomeOf, capabilityNames } from './events.js';
import { RunBook, toFile } from './runs.js';
import { matches } from './link.js';
import * as say from './wording.js';

const ev = (type, ts, data = {}, ids = { agent_id: 'agt_1' }) => ({ agent: 'a', type, ts, data, ...ids });
const call = (args, resolved_ips = []) => normalise(ev('tool_call', 1, { tool: 'fetch_url', args, resolved_ips }));
const net = (data) => normalise(ev('net_blocked', 1, { verdict: 'deny', kind: 'net.connect', ...data }));
// What the bridge really sends: the address repeated as the "hostname".
const real = (ip, port) => net({ dst_ip: ip, dst_port: port, target: `${ip}:${port}`, hostname: `${ip}:${port}` });

function runOf(...events) {
  const book = new RunBook();
  for (const e of events) book.add(e);
  return book.list()[0];
}

test('events: verdict beats the type name', () => {
  const e = normalise(ev('file_allowed', 1, { verdict: 'audit', kind: 'file.open', path: '/x' }));
  assert.equal(e.verdict, 'audit');
  assert.equal(normalise(ev('connect_blocked', 1, {})).verdict, 'deny');
});

test('events: old field names still work', () => {
  assert.equal(normalise(ev('user_input', 1, { prompt: 'hi' })).text, 'hi');
  assert.equal(normalise(ev('tool_result', 1, { result_preview: 'x' })).ok, null);
});

test('events: anything unknown or malformed is ignored', () => {
  for (const bad of [null, {}, { type: 'x', ts: 1 }, { type: 'stdout' }, { type: 'stdout', ts: NaN }, 'x']) {
    assert.equal(normalise(bad), null);
  }
});

test('events: a repeated address is not a hostname', () => {
  assert.equal(real('1.2.3.4', 80).host, '');
  assert.equal(net({ dst_ip: '1.2.3.4', dst_port: 80, hostname: 'evil.com' }).host, 'evil.com');
});

test('audit only means "would be blocked" in audit mode, for checks that can block', () => {
  const audit = (type, data) => normalise(ev(type, 1, { verdict: 'audit', ...data }));
  const connect = audit('net_allowed', { kind: 'net.connect', dst_ip: '1.2.3.4', dst_port: 80 });
  assert.equal(outcomeOf(connect, 'audit'), 'would-block');
  assert.equal(outcomeOf(connect, 'enforce'), 'recorded');
  assert.equal(outcomeOf(connect, null), 'recorded');
  for (const e of [
    audit('net_allowed', { kind: 'net.sendto' }),
    audit('net_allowed', { kind: 'net.connect', family: 10 }),
    audit('exec_allowed', { kind: 'exec', filename: '/bin/sh' }),
    audit('file_allowed', { kind: 'file.open', path: '' }),
  ]) assert.equal(outcomeOf(e, 'audit'), 'recorded', e.kind);
});

test('capability masks above bit 31 are read correctly', () => {
  assert.deepEqual(capabilityNames(2 ** 21 + 2 ** 39), ['CAP_SYS_ADMIN', 'CAP_BPF']);
});

test('link: a hostname call links to an address through resolved_ips', () => {
  const c = call({ url: 'http://example.com/page' }, ['93.184.216.34']);
  assert.ok(matches(c, real('93.184.216.34', 80)));
  assert.ok(!matches(c, real('93.184.216.34', 443)), 'the port must match too');
  assert.ok(!matches(c, real('1.1.1.1', 80)), 'an unrelated address never links');
  assert.ok(!matches(call({ url: 'http://example.com' }), real('93.184.216.34', 80)), 'no lookup, no link');
});

test('link: names must match whole', () => {
  const evil = net({ dst_ip: '9.9.9.9', dst_port: 80, hostname: 'evil.com' });
  assert.ok(matches(call({ url: 'http://evil.com/x' }), evil));
  assert.ok(!matches(call({ url: 'http://notevil.com' }), evil));
  assert.ok(!matches(call({ url: 'http://evil.com.example' }), evil));
  assert.ok(matches(call({ host: 'evil.com' }), evil));
  assert.ok(matches(call({ target: 'evil.com:80' }), evil));
  const file = normalise(ev('file_blocked', 1, { kind: 'file.open', path: '/etc/shadow' }));
  assert.ok(matches(call({ path: '/etc/shadow' }), file));
  assert.ok(matches(call({ cmd: 'cat /etc/shadow' }), file));
  assert.ok(!matches(call({ path: '/etc/shadow.bak' }), file));
});

test('runs: two launches of one agent stay apart', () => {
  const book = new RunBook();
  book.add(ev('session_start', 1));
  book.add(ev('session_start', 1.1, {}, { agent_id: 'agt_2' }));
  book.add(ev('net_blocked', 1.2, {}, { agent_id: 'agt_2' }));
  assert.deepEqual(book.list().map((r) => [r.id, r.events.length]), [['agt_2', 2], ['agt_1', 1]]);
});

test('runs: without ids, runs split by name at start and end', () => {
  const book = new RunBook();
  const add = (type, ts) => book.add(ev(type, ts, { exit_code: 0 }, {}));
  add('session_start', 1); add('tool_call', 2); add('stopped', 3); add('net_allowed', 3.5);
  assert.equal(book.list().length, 1);
  add('tool_call', 10);
  assert.equal(book.list().length, 2);
  add('session_start', 11);
  assert.equal(book.list().length, 3);
});

test('runs: a reused session id long after the end is a new run', () => {
  const book = new RunBook();
  const ids = { session_id: 'mock-1' };
  book.add(ev('stopped', 1, {}, ids));
  book.add(ev('net_allowed', 5, {}, ids));
  assert.equal(book.list().length, 1);
  book.add(ev('tool_call', 100, {}, ids));
  assert.equal(new Set(book.list().map((r) => r.id)).size, 2);
});

test('runs: the daemon has the last word on how a run ended', () => {
  const run = runOf(ev('stopped', 2, { exit_code: 0 }), ev('crashed', 2.1, { exit_code: 137, source: 'daemon' }));
  assert.equal(run.status, 'crashed');
  assert.equal(run.exitCode, 137);
  const other = runOf(ev('crashed', 2, { exit_code: 2, reason: 'no key', source: 'daemon' }), ev('stopped', 2.1, { exit_code: 0 }));
  assert.equal(other.status, 'crashed');
});

test('runs: a named policy snapshot is kept', () => {
  const run = runOf(
    ev('session_start', 1, { launch_mode: 'daemon', mode: 'enforce', policy: { id: 6, name: 'p', mode: 'enforce', allowed_hosts: ['a'] } }),
    ev('session_start', 1.1, { launch_mode: 'local', allowed_hosts: ['b'] }),
  );
  assert.equal(run.policy.name, 'p');
  assert.equal(run.launchMode, 'daemon');
});

test('runs: losing the relay leaves a visible gap, even if the run goes on', () => {
  const book = new RunBook();
  book.add(ev('tool_call', 1));
  book.markLost();
  assert.equal(book.list()[0].status, 'incomplete');
  book.add(ev('stopped', 9, { exit_code: 0 }));
  const run = book.list()[0];
  assert.equal(run.status, 'finished');
  assert.match(say.runSubtitle(run), /Some events are missing/);
});

test('runs: thousands of quiet checks are counted, and blocks are always kept', () => {
  const book = new RunBook();
  for (let i = 0; i < 5000; i++) book.add(ev('file_allowed', 1 + i / 1e4, { verdict: 'allow', kind: 'file.open', path: `/f${i}` }));
  book.add(ev('file_blocked', 2, { verdict: 'deny', kind: 'file.open', path: '/etc/shadow' }));
  book.add(ev('stopped', 3, { exit_code: 0 }));
  const run = book.list()[0];
  assert.equal(run.dropped, 3000);
  assert.equal(say.runTitle(run), '1 of 5001 kernel checks blocked');
});

test('runs: save and load round-trips, and rejects other files', () => {
  const run = runOf(ev('session_start', 1), ev('user_input', 2, { text: 'hi' }), ev('stopped', 3, { exit_code: 0 }));
  const book = new RunBook();
  const back = book.load(JSON.parse(JSON.stringify(toFile(run))), { id: 'x', source: 'import' });
  assert.equal(back.status, 'finished');
  assert.equal(back.task, 'hi');
  // A live run with the same agent id must not land in the imported copy.
  book.add(ev('tool_call', 4));
  assert.equal(book.list().length, 2);
  assert.throws(() => book.load({ hello: 1 }), /isn't a Cerberus run/);
  assert.throws(() => book.load({ format: 'cerberus-run', version: 1, events: [{ a: 1 }] }), /no events/);
});

test('wording: titles never claim more than the events show', () => {
  const end = ev('stopped', 5, { exit_code: 0 });
  const allow = (ts) => ev('net_allowed', ts, { verdict: 'allow', kind: 'net.connect', dst_ip: '1.1.1.1', dst_port: 443 });
  const deny = (ts) => ev('net_blocked', ts, { verdict: 'deny', kind: 'net.connect', dst_ip: '2.2.2.2', dst_port: 80 });
  assert.equal(say.runTitle(runOf(allow(1), deny(2), end)), '1 of 2 connections blocked');
  assert.equal(say.runTitle(runOf(allow(1), allow(2), end)), 'All 2 connections allowed');
  assert.equal(say.runTitle(runOf(deny(1), end)), 'The only connection was blocked');
  assert.equal(say.runTitle(runOf(ev('session_start', 1, { launch_mode: 'daemon' }), end)), 'The kernel recorded no checks');
  assert.equal(say.runTitle(runOf(ev('session_start', 1, { launch_mode: 'local' }), end)), 'This run was not sandboxed');
  assert.equal(say.runTitle(runOf(ev('session_start', 1, { mode: 'audit' }),
    ev('net_allowed', 2, { verdict: 'audit', kind: 'net.connect', dst_ip: '2.2.2.2', dst_port: 80 }), end)),
  'The only connection would be blocked');
  assert.equal(say.runTitle(runOf(ev('net_allowed', 2, { verdict: 'audit', kind: 'net.sendto' }), end)), 'The kernel recorded no checks');
});

test('wording: headlines name the host the agent asked for', () => {
  const c = call({ url: 'http://example.com' }, ['93.184.216.34']);
  const e = real('93.184.216.34', 80);
  assert.equal(say.kernelHeadline(e, 'blocked', c), 'Blocked: example.com is not an allowed host');
  assert.equal(say.kernelHeadline(e, 'blocked'), 'Blocked: 93.184.216.34:80 is not an allowed host');
  const clear = { ...e, reasonCode: 'cleartext_egress_denied' };
  assert.equal(say.kernelHeadline(clear, 'blocked', c), 'Blocked: port 80 on example.com is not encrypted');
  const cap = normalise(ev('cred_blocked', 1, { kind: 'creds.capset', cap_effective: 2 ** 21, target: 'capset: 0x200000' }));
  assert.equal(say.kernelHeadline(cap, 'blocked', undefined, { capabilities: ['CAP_SYS_ADMIN'] }), 'Blocked: CAP_SYS_ADMIN is forbidden');
});

test('runs: checks from a sender that reports nothing else are not called running or incomplete', () => {
  const run = runOf(ev('file_blocked', 1, { verdict: 'deny', kind: 'file.open', path: '/etc/shadow' }));
  const back = new RunBook().load(toFile(run), { id: 'x' });
  for (const r of [run, back]) {
    assert.equal(say.runTitle(r), 'The only kernel check was blocked');
    assert.equal(say.runStatus(r), '1 blocked');
  }
});

test('runs: a scripted run is still called scripted after saving and opening it', () => {
  const run = { ...runOf(ev('session_start', 0), ev('stopped', 1, { exit_code: 0 })), source: 'scripted' };
  const file = toFile(run);
  assert.equal(file.recorded_at, null);
  assert.equal(new RunBook().load(file, { id: 'x', source: 'import' }).source, 'scripted');
});

test('wording: a run joined partway says events are missing', () => {
  const end = ev('stopped', 5, { exit_code: 0 });
  assert.match(say.runSubtitle(runOf(ev('tool_call', 1), end)), /Some events are missing/);
  assert.doesNotMatch(say.runSubtitle(runOf(ev('session_start', 0), ev('tool_call', 1), end)), /missing/);
});
