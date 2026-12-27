// Run with: node --test viewer/server/server.test.js
//
// Starts the real server on a spare port, with a small Node script standing
// in for `agentctl` so no daemon, sudo or Linux is needed.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { WebSocket } = require('ws');

const POLICY = `name: scenario-6-llm-baseline
mode: enforce
command:
  - /usr/bin/python3
env:
  AGENT_TASK: "old"
allowed_hosts:
  - example.com:443
allowed_paths:
  - /
`;

async function freePort() {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  return port;
}

async function start(t, stub) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-server-'));
  await fs.writeFile(path.join(dir, '06-llm-baseline.yaml'), POLICY);
  // Outside the policy folder, and with no spaces: the args env is split on them.
  const stubFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'agentctl-')), 'stub.js');
  await fs.writeFile(stubFile, stub);
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), SCENARIOS_DIR: dir, AGENTCTL_CMD: process.execPath,
    AGENTCTL_BASE_ARGS: stubFile, EVIL_SERVER_DISABLED: '1', SERVE_STATIC: '1' };
  delete env.OPENAI_API_KEY;
  delete env.VIEWER_TOKEN;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  await new Promise((resolve) => child.stdout.on('data', (b) => { if (String(b).includes('listening')) resolve(); }));
  const base = `http://127.0.0.1:${port}`;
  const post = (url, body, type = 'application/json') =>
    fetch(base + url, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
  return { base, dir, post, ws: `ws://127.0.0.1:${port}` };
}

// Connect with a role and collect every message.
async function connect(t, url, role) {
  const ws = new WebSocket(url);
  const got = [];
  const waiting = [];
  ws.on('message', (raw) => {
    got.push(JSON.parse(raw));
    for (const w of [...waiting]) w();
  });
  await once(ws, 'open');
  ws.send(JSON.stringify({ role }));
  t.after(() => ws.terminate());
  const until = (match) => new Promise((resolve) => {
    const check = () => {
      const hit = got.find(match);
      if (hit) { waiting.splice(waiting.indexOf(check), 1); resolve(hit); }
    };
    waiting.push(check);
    check();
  });
  return { ws, got, until, send: (o) => ws.send(JSON.stringify(o)) };
}

const STARTED = `
const text = require('fs').readFileSync(process.argv[2], 'utf8');
require('fs').writeFileSync(__dirname + '/seen.yaml', text);
console.log('Started x  pid=9  cgroup=/sys/fs/cgroup/agent-sandbox/agt_00ff');
`;

test('a task runs through agentctl and announces its policy', async (t) => {
  const s = await start(t, STARTED);
  const viewer = await connect(t, s.ws, 'viewer');
  await viewer.until((e) => e.type === 'relay_status');

  const res = await s.post('/api/llm/run', { task: 'Fetch a page' });
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true, agent_id: 'agt_00ff', name: 'llm-agent' });

  const started = await viewer.until((e) => e.type === 'session_start');
  assert.equal(started.agent_id, 'agt_00ff');
  assert.equal(started.data.policy.name, 'llm-baseline');
  assert.deepEqual(started.data.policy.allowed_hosts, ['example.com:443']);
  assert.deepEqual(await fs.readdir(s.dir), ['06-llm-baseline.yaml']);
});

test('testing a policy returns the new run', async (t) => {
  const s = await start(t, STARTED);
  const res = await s.post('/api/policies/6/run', {});
  assert.equal(res.status, 202);
  assert.equal((await res.json()).agent_id, 'agt_00ff');
  assert.equal((await s.post('/api/policies/99/run', {})).status, 404);
});

test('a refused launch reports the real reason', async (t) => {
  const s = await start(t, 'console.error("daemon is not running"); process.exit(4)');
  const res = await s.post('/api/llm/run', { task: 'x' });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).message, 'daemon is not running');
  assert.equal((await s.post('/api/llm/run', { task: ' ' })).status, 400);
});

test('requests that are not JSON are refused, so other websites cannot use the API', async (t) => {
  const s = await start(t, STARTED);
  for (const url of ['/api/policies', '/api/policies/6/run', '/api/llm/run']) {
    assert.equal((await s.post(url, { task: 'x' }, 'text/plain')).status, 415, url);
  }
});

test('daemon status follows the bridge and returns to unknown without it', async (t) => {
  const s = await start(t, STARTED);
  const viewer = await connect(t, s.ws, 'viewer');
  assert.equal((await viewer.until((e) => e.type === 'relay_status')).data.daemon, 'unknown');
  const bridge = await connect(t, s.ws, 'sender');
  bridge.send({ type: 'daemon_status', data: { connected: true } });
  await viewer.until((e) => e.data.daemon === 'connected');
  bridge.send({ type: 'daemon_status', data: { connected: false } });
  await viewer.until((e) => e.data.daemon === 'offline');
  viewer.got.length = 0;
  bridge.ws.close();
  await viewer.until((e) => e.data.daemon === 'unknown');
  const health = await (await fetch(`${s.base}/api/healthz`)).json();
  assert.equal(health.daemon, 'unknown');
  assert.equal(health.ai_summary_available, false);
});
