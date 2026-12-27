// P5 viewer — WebSocket relay + (optionally) static-dashboard server
//
// Sits between event senders (P2 daemon, P4 orchestrator) and event viewers
// (the React dashboard in the browser). Does not generate real events itself;
// it just forwards JSON messages from senders to all connected viewers.
//
// Each new client must send a handshake within HANDSHAKE_TIMEOUT_MS:
//   { "role": "sender", "name": "p4-orchestrator" }   // pushes events in
//   { "role": "viewer" }                               // receives events out
// If no handshake arrives in time, the client is classified as a viewer.
//
// Run modes:
//   node server.js                  # relay only (HTTP root prints a hint)
//   MOCK_EVENTS=1 node server.js    # also emit fake events every 2s
//   SERVE_STATIC=1 node server.js   # also serve viewer-app/dist on same port
//                                   #   (this is what start-viewer.sh uses)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');
const {
  runScenario, runTask, listScenarios, agentIdFrom, RunnerError,
} = require('./runner');
const { loadPermissions } = require('./manifest');
const policyStore = require('./policy_store');
const { startAnalyser } = require('./analyser');

const PORT = Number(process.env.PORT) || 8765;
// Default loopback-only: the relay forwards privileged kernel events with no
// origin check or per-event signature, so the only thing keeping a network
// peer from spoofing or harvesting them is who can reach the socket.
// Override via HOST=0.0.0.0 only if you understand and accept that exposure.
const HOST = process.env.HOST || '127.0.0.1';
const HANDSHAKE_TIMEOUT_MS = 3000;
const MOCK_INTERVAL_MS = 2000;
const MOCK_ENABLED = process.env.MOCK_EVENTS === '1';
const SERVE_STATIC = process.env.SERVE_STATIC === '1';
// Optional shared secret. When set, the sender handshake must include
// { token: VIEWER_TOKEN } or it will be rejected. Viewers are unauthenticated
// (loopback bind is the access control there).
const VIEWER_TOKEN = process.env.VIEWER_TOKEN || '';
// Cap individual WebSocket frames so a hostile sender cannot drive memory
// growth via a single huge message.
const WS_MAX_PAYLOAD = Number(process.env.WS_MAX_PAYLOAD) || 1 * 1024 * 1024;
// Policy that free-form tasks run under.
const LLM_POLICY = process.env.LLM_POLICY || 'llm-baseline';
// Drop a viewer whose internal send buffer exceeds this — slow viewers must
// not back up the relay across all other consumers.
const WS_MAX_BUFFER  = Number(process.env.WS_MAX_BUFFER) || 8 * 1024 * 1024;

// dist/ lives next to viewer-app/, which lives next to server/.
const DIST_ROOT = path.resolve(__dirname, '..', 'viewer-app', 'dist');

// Scenario / policy runner config — overridable via env so a different
// deployment doesn't need a code edit. Defaults match the Vagrant VM
// layout the rest of this repo assumes.
const SCENARIOS_DIR = process.env.SCENARIOS_DIR ||
  '/home/vagrant/agentsandbox/examples/playground';
const AGENTCTL_CMD  = process.env.AGENTCTL_CMD  || 'sudo';
const AGENTCTL_BASE_ARGS = process.env.AGENTCTL_BASE_ARGS
  ? process.env.AGENTCTL_BASE_ARGS.split(' ')
  : ['-n', '/home/vagrant/agentsandbox/bin/agentctl', '--socket=/run/agent-sandbox.sock', 'run', '-f'];
const SCENARIO_TIMEOUT_MS = Number(process.env.SCENARIO_TIMEOUT_MS) || 60_000;
const SCENARIOS_ENABLED = process.env.SCENARIOS_DISABLED !== '1';
const SCENARIO_MAX_INFLIGHT = Number(process.env.SCENARIO_MAX_INFLIGHT) || 4;
let scenarioInflight = 0;

// In-memory tracker of recent agent runs. Populated when /api/scenarios/run
// or /api/policies/:id/run launches an agent, and served by /api/agents. Bounded to AGENT_HISTORY_MAX so
// a long-running session doesn't grow without bound.
const AGENT_HISTORY_MAX = 32;
const agentHistory = []; // newest-last; entries: { policy_id, name, started_at, exit_code, ok, last_message }

function recordAgentRun(entry) {
  agentHistory.push(entry);
  if (agentHistory.length > AGENT_HISTORY_MAX) agentHistory.shift();
}

function patchLastAgentRun(predicate, patch) {
  for (let i = agentHistory.length - 1; i >= 0; i--) {
    if (predicate(agentHistory[i])) {
      Object.assign(agentHistory[i], patch);
      return true;
    }
  }
  return false;
}

const senders = new Set();
const viewers = new Set();

let nextClientId = 1;

// Auto-start the prompt_injection example's evil_server.py so the prompt-injection demo
// (scenario 08) is self-contained — the LLM fetches the page from this
// server and sees the hidden injection instruction. Disable by setting
// EVIL_SERVER_DISABLED=1; override the port via EVIL_SERVER_PORT (also
// flow into the manifest's allowed_hosts).
const EVIL_SERVER_PORT = Number(process.env.EVIL_SERVER_PORT) || 8888;
const EVIL_SERVER_DISABLED = process.env.EVIL_SERVER_DISABLED === '1';
const EVIL_SERVER_SCRIPT = process.env.EVIL_SERVER_SCRIPT ||
  path.resolve(__dirname, '..', '..', 'orchestrator', 'examples', 'prompt_injection', 'evil_server.py');
let evilServerChild = null;
function maybeStartEvilServer() {
  if (EVIL_SERVER_DISABLED) return;
  // If the port is already taken, assume someone (a previous viewer
  // session, a manual run) is already serving it and don't double-start.
  const probe = require('node:net').createConnection({ host: '127.0.0.1', port: EVIL_SERVER_PORT, timeout: 250 });
  probe.on('connect', () => { probe.destroy(); });
  probe.on('timeout', () => { probe.destroy(); spawnEvilServer(); });
  probe.on('error', () => { spawnEvilServer(); });
}
function spawnEvilServer() {
  if (evilServerChild) return;
  try {
    evilServerChild = require('node:child_process').spawn(
      process.env.LLM_AGENT_PYTHON || 'python3',
      [EVIL_SERVER_SCRIPT],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    evilServerChild.unref();
    log(`evil-server: spawned pid=${evilServerChild.pid} on :${EVIL_SERVER_PORT} (script=${EVIL_SERVER_SCRIPT})`);
    // A missing python3 arrives as an 'error' event, not an exception.
    evilServerChild.on('error', (err) => {
      warn(`evil-server: ${err.message} — the prompt-injection demo will not work`);
      evilServerChild = null;
    });
    evilServerChild.stderr.on('data', (b) => process.stderr.write(`[evil-server] ${b}`));
    evilServerChild.on('close', (code) => {
      log(`evil-server: exit code=${code}`);
      evilServerChild = null;
    });
  } catch (err) {
    warn(`evil-server: spawn failed (${err.message}) — prompt-injection demo will fail until it is started manually`);
  }
}
maybeStartEvilServer();

// Per-run AI summaries. Null when the server has no OpenAI key.
const analyser = startAnalyser((rawJson) => broadcastToViewers(rawJson, null));

// Whether the daemon is reachable, as reported by the bridge — the only
// component that actually talks to it. 'unknown' until a bridge reports, and
// again if that bridge goes away: the viewer must not claim more than this.
let daemonStatus = 'unknown';
let daemonReporter = null;

function relayStatus() {
  return JSON.stringify({
    type: 'relay_status',
    ts: Date.now() / 1000,
    data: { daemon: daemonStatus, ai_summary_available: analyser !== null },
  });
}

function setDaemonStatus(status, reporter) {
  daemonReporter = reporter;
  if (status === daemonStatus) return;
  daemonStatus = status;
  broadcastToViewers(relayStatus(), null);
}

function ts() {
  return new Date().toISOString();
}

function log(...args) {
  console.log(`[${ts()}]`, ...args);
}

function warn(...args) {
  console.warn(`[${ts()}]`, ...args);
}

function describe(client) {
  const role = client.role || 'unknown';
  const name = client.name ? ` "${client.name}"` : '';
  return `#${client.id} ${role}${name}`;
}

function broadcastToViewers(rawJson, fromClient) {
  if (viewers.size === 0) return;
  let delivered = 0;
  let dropped = 0;
  // Iterate over a snapshot so we can mutate viewers as we go.
  for (const viewer of [...viewers]) {
    if (viewer.ws.readyState !== WebSocket.OPEN) continue;
    if (viewer.ws.bufferedAmount > WS_MAX_BUFFER) {
      // Slow viewer: closing 1011 is "internal error", which is the closest
      // standard code for "we're dropping you to protect everyone else".
      warn(`dropping slow viewer ${describe(viewer)} (bufferedAmount=${viewer.ws.bufferedAmount})`);
      try { viewer.ws.close(1011, 'backpressure'); } catch (_) {}
      viewers.delete(viewer);
      dropped += 1;
      continue;
    }
    viewer.ws.send(rawJson);
    delivered += 1;
  }
  if (fromClient) {
    if (dropped > 0) {
      log(`relayed event from ${describe(fromClient)} → ${delivered} viewer(s), dropped ${dropped} slow`);
    } else {
      log(`relayed event from ${describe(fromClient)} → ${delivered} viewer(s)`);
    }
  }
}

function addViewer(client) {
  client.role = 'viewer';
  viewers.add(client);
  try { client.ws.send(relayStatus()); } catch (_) {}
}

function handleHandshake(client, msg) {
  const role = msg && msg.role;
  if (role === 'sender') {
    if (VIEWER_TOKEN && msg.token !== VIEWER_TOKEN) {
      warn(`handshake: ${describe(client)} rejected (sender token mismatch)`);
      try { client.ws.close(4401, 'unauthorized'); } catch (_) {}
      return false;
    }
    client.role = 'sender';
    client.name = typeof msg.name === 'string' ? msg.name : 'unnamed-sender';
    senders.add(client);
    log(`handshake: ${describe(client)} registered (${senders.size} sender(s) total)`);
  } else if (role === 'viewer') {
    addViewer(client);
    log(`handshake: ${describe(client)} registered (${viewers.size} viewer(s) total)`);
  } else {
    warn(`handshake: ${describe(client)} sent unknown role "${role}", defaulting to viewer`);
    addViewer(client);
  }
  return true;
}

function defaultToViewer(client) {
  if (client.role) return;
  addViewer(client);
  warn(
    `handshake timeout after ${HANDSHAKE_TIMEOUT_MS}ms for ${describe(client)}, ` +
      `defaulting to viewer (${viewers.size} viewer(s) total)`
  );
}

function removeClient(client) {
  if (client.role === 'sender') senders.delete(client);
  else if (client.role === 'viewer') viewers.delete(client);
  if (client === daemonReporter) setDaemonStatus('unknown', null);
}

// ---------------------------------------------------------------------------
// Static-file handler — serves viewer-app/dist/ when SERVE_STATIC=1.
// Hand-rolled to avoid pulling in serve-static / express. Vite emits a tiny
// set of file types so the content-type table stays small.
// ---------------------------------------------------------------------------
const CONTENT_TYPES = {
  '.html':  'text/html; charset=utf-8',
  '.js':    'application/javascript; charset=utf-8',
  '.mjs':   'application/javascript; charset=utf-8',
  '.css':   'text/css; charset=utf-8',
  '.json':  'application/json; charset=utf-8',
  '.map':   'application/json; charset=utf-8',
  '.svg':   'image/svg+xml',
  '.png':   'image/png',
  '.jpg':   'image/jpeg',
  '.jpeg':  'image/jpeg',
  '.ico':   'image/x-icon',
  '.woff':  'font/woff',
  '.woff2': 'font/woff2',
  '.ttf':   'font/ttf',
  '.txt':   'text/plain; charset=utf-8',
};

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

function sendPlain(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('request body too large');
        err.httpStatus = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8') || '{}';
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        const wrapped = new Error(`invalid JSON: ${err.message}`);
        wrapped.httpStatus = 400;
        reject(wrapped);
      }
    });
    req.on('error', reject);
  });
}

// Launch an agent and record it. `launch` returns a runner result. agentctl
// exits as soon as the daemon has started the agent, so this does not wait
// for the agent to finish.
async function launchAgent(name, origin, launch) {
  if (scenarioInflight >= SCENARIO_MAX_INFLIGHT) {
    const e = new Error(`at most ${SCENARIO_MAX_INFLIGHT} concurrent runs`);
    e.code = 'too_many_inflight';
    throw e;
  }
  scenarioInflight += 1;
  const startedAt = new Date().toISOString();
  recordAgentRun({ name, origin, started_at: startedAt, state: 'running' });
  log(`run requested: name=${JSON.stringify(name)} origin=${origin} inflight=${scenarioInflight}`);
  try {
    const result = await launch();
    patchLastAgentRun(
      (e) => e.name === name && e.started_at === startedAt,
      {
        state: 'finished',
        ok: result.ok,
        exit_code: result.exitCode,
        last_message: result.ok ? `exit ${result.exitCode}` :
          (result.stderr ? result.stderr.split('\n')[0] : `exit ${result.exitCode}`),
      },
    );
    return result;
  } catch (err) {
    patchLastAgentRun(
      (e) => e.name === name && e.started_at === startedAt,
      { state: 'errored', ok: false, last_message: err.message },
    );
    throw err;
  } finally {
    scenarioInflight -= 1;
  }
}

const runnerOpts = () => ({
  manifestsDir: SCENARIOS_DIR,
  command: AGENTCTL_CMD,
  baseArgs: AGENTCTL_BASE_ARGS,
  timeoutMs: SCENARIO_TIMEOUT_MS,
});

// Launch under a policy, then tell viewers which rules this run started with.
// The snapshot matters: the policy may be edited while the run is on screen.
async function launchUnderPolicy(policy, agentName, origin, launch) {
  const startedAt = Date.now() / 1000;
  const result = await launchAgent(agentName, origin, launch);
  if (!result.ok) {
    const e = new Error(result.stderr.trim() || `agentctl stopped with exit code ${result.exitCode}`);
    e.code = 'launch_failed';
    throw e;
  }
  const agentId = agentIdFrom(result.stdout);
  if (agentId) {
    const event = {
      agent: agentName,
      agent_id: agentId,
      type: 'session_start',
      ts: startedAt,
      data: {
        launch_mode: 'daemon',
        mode: policy.mode,
        policy: {
          id: policy.id,
          name: policy.name,
          mode: policy.mode,
          allowed_hosts: policy.allowed_hosts,
          allowed_paths: policy.allowed_paths,
          allowed_bins: policy.allowed_bins,
          forbidden_caps: policy.forbidden_caps,
          deny_cleartext_egress: policy.deny_cleartext_egress,
        },
      },
    };
    if (analyser) analyser.observe(event);
    broadcastToViewers(JSON.stringify(event), null);
  }
  return { ok: true, agent_id: agentId, name: agentName };
}

function sendLaunchError(res, err) {
  const status = {
    too_many_inflight: 429, invalid_task: 400, invalid_name: 400, invalid: 400,
    not_found: 404, timeout: 504, launch_failed: 502,
  }[err.code] || 500;
  if (status === 500) warn(`launch failed: ${err.stack || err.message}`);
  sendJson(res, status, { error: err.code || 'internal', message: err.message });
}

// /api/* dispatcher. Returns true if it answered the request.
async function handleApiRequest(req, res, urlPath) {
  // Browsers let any website send a plain-text POST to localhost, and a POST
  // here can write a policy or start an agent. Requiring JSON makes the
  // browser ask permission first (a CORS preflight), which we never grant.
  if (req.method === 'POST' || req.method === 'PUT') {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
      sendJson(res, 415, { error: 'json_required', message: 'Send the request as application/json.' });
      return true;
    }
  }

  // Health of the relay, plus what it knows about the daemon ('connected',
  // 'offline' or 'unknown'). A 200 here says nothing about the daemon.
  if (req.method === 'GET' && urlPath === '/api/healthz') {
    sendJson(res, 200, {
      ok: true,
      ts: ts(),
      inflight: scenarioInflight,
      daemon: daemonStatus,
      ai_summary_available: analyser !== null,
    });
    return true;
  }

  // Scenarios — list (each entry includes its parsed permissions).
  if (req.method === 'GET' && urlPath === '/api/scenarios') {
    if (!SCENARIOS_ENABLED) {
      sendJson(res, 200, { enabled: false, scenarios: [] });
      return true;
    }
    try {
      const stems = await listScenarios({ manifestsDir: SCENARIOS_DIR });
      const scenarios = await Promise.all(stems.map(async (name) => {
        const r = await loadPermissions(name, SCENARIOS_DIR);
        if (r.ok) return { name, permissions: r.summary };
        return { name, permissions: null, parse_error: r.error };
      }));
      sendJson(res, 200, { enabled: true, scenarios, dir: SCENARIOS_DIR });
    } catch (err) {
      warn(`/api/scenarios: ${err.message}`);
      sendJson(res, 500, { error: 'list_failed', message: err.message });
    }
    return true;
  }

  // Scenarios — run by stem.
  if (req.method === 'POST' && urlPath === '/api/scenarios/run') {
    if (!SCENARIOS_ENABLED) {
      sendJson(res, 503, { error: 'scenarios_disabled' });
      return true;
    }
    let body;
    try { body = await readJsonBody(req); }
    catch (err) { sendJson(res, err.httpStatus || 400, { error: 'bad_body', message: err.message }); return true; }
    try {
      const stem = body && body.name;
      const result = await launchAgent(stem, 'scenario_runner', () => runScenario(stem, runnerOpts()));
      sendJson(res, 200, {
        ok: result.ok, exit_code: result.exitCode, signal: result.signal,
        stdout: result.stdout, stderr: result.stderr, scenario: body && body.name,
      });
    } catch (err) {
      if (err && err.code === 'too_many_inflight') {
        sendJson(res, 429, { error: err.code, message: err.message });
      } else if (err instanceof RunnerError) {
        const status = err.code === 'invalid_name' ? 400 :
          err.code === 'not_found' ? 404 :
          err.code === 'timeout' ? 504 : 500;
        sendJson(res, status, { error: err.code, message: err.message });
      } else {
        warn(`scenario run failed: ${err.stack || err.message}`);
        sendJson(res, 500, { error: 'internal', message: err.message });
      }
    }
    return true;
  }

  // Policies — list. Backed by examples/playground/*.yaml files.
  if (req.method === 'GET' && urlPath === '/api/policies') {
    try {
      const policies = await policyStore.listAll(SCENARIOS_DIR);
      sendJson(res, 200, policies);
    } catch (err) {
      warn(`/api/policies list: ${err.message}`);
      sendJson(res, 500, { error: 'list_failed', message: err.message });
    }
    return true;
  }

  // Policies — create.
  if (req.method === 'POST' && urlPath === '/api/policies') {
    let body;
    try { body = await readJsonBody(req); }
    catch (err) { sendJson(res, err.httpStatus || 400, { error: 'bad_body', message: err.message }); return true; }
    try {
      const created = await policyStore.create(body, SCENARIOS_DIR);
      sendJson(res, 201, created);
    } catch (err) {
      if (err instanceof policyStore.PolicyStoreError) {
        const status = err.code === 'invalid' ? 400 :
          err.code === 'conflict' ? 409 : 500;
        sendJson(res, status, { error: err.code, message: err.message });
      } else {
        warn(`/api/policies create: ${err.stack || err.message}`);
        sendJson(res, 500, { error: 'internal', message: err.message });
      }
    }
    return true;
  }

  // Policies — get / update / delete by id.
  const policyMatch = /^\/api\/policies\/(\d+)$/.exec(urlPath);
  if (policyMatch) {
    const id = Number(policyMatch[1]);
    if (req.method === 'GET') {
      try { sendJson(res, 200, await policyStore.getById(id, SCENARIOS_DIR)); }
      catch (err) {
        if (err instanceof policyStore.PolicyStoreError && err.code === 'not_found') {
          sendJson(res, 404, { error: err.code, message: err.message });
        } else {
          sendJson(res, 500, { error: 'internal', message: err.message });
        }
      }
      return true;
    }
    if (req.method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); }
      catch (err) { sendJson(res, err.httpStatus || 400, { error: 'bad_body', message: err.message }); return true; }
      try {
        const updated = await policyStore.update(id, body, SCENARIOS_DIR);
        sendJson(res, 200, updated);
      } catch (err) {
        if (err instanceof policyStore.PolicyStoreError) {
          const status = err.code === 'invalid' ? 400 :
            err.code === 'not_found' ? 404 : 500;
          sendJson(res, status, { error: err.code, message: err.message });
        } else {
          sendJson(res, 500, { error: 'internal', message: err.message });
        }
      }
      return true;
    }
    if (req.method === 'DELETE') {
      try {
        await policyStore.remove(id, SCENARIOS_DIR);
        res.writeHead(204); res.end();
      } catch (err) {
        if (err instanceof policyStore.PolicyStoreError && err.code === 'not_found') {
          sendJson(res, 404, { error: err.code, message: err.message });
        } else {
          sendJson(res, 500, { error: 'internal', message: err.message });
        }
      }
      return true;
    }
  }

  // Policies — next id helper for the "create" form.
  if (req.method === 'GET' && urlPath === '/api/policies/next-id') {
    try { sendJson(res, 200, { id: await policyStore.nextId(SCENARIOS_DIR) }); }
    catch (err) { sendJson(res, 500, { error: 'internal', message: err.message }); }
    return true;
  }

  // Policies — start a real agent under this policy.
  const runMatch = /^\/api\/policies\/(\d+)\/run$/.exec(urlPath);
  if (req.method === 'POST' && runMatch) {
    try {
      const policy = await policyStore.getById(Number(runMatch[1]), SCENARIOS_DIR);
      const stem = await policyStore.scenarioStemForId(policy.id, SCENARIOS_DIR);
      sendJson(res, 202, await launchUnderPolicy(policy, policy.display_name, `policy ${policy.id}`,
        () => runScenario(stem, runnerOpts())));
    } catch (err) {
      sendLaunchError(res, err);
    }
    return true;
  }

  // Active agents — most-recent first slice of agentHistory.
  if (req.method === 'GET' && urlPath === '/api/agents') {
    sendJson(res, 200, { agents: agentHistory.slice().reverse() });
    return true;
  }

  // LLM agent — run a free-form task in the sandbox. This goes through
  // agentctl under LLM_POLICY, never by starting Python here: a process
  // started by the relay would be outside the sandbox, with no kernel checks.
  if (req.method === 'POST' && urlPath === '/api/llm/run') {
    let body;
    try { body = await readJsonBody(req); }
    catch (err) { sendJson(res, err.httpStatus || 400, { error: 'bad_body', message: err.message }); return true; }
    try {
      const policy = (await policyStore.listAll(SCENARIOS_DIR)).find((p) => p.name === LLM_POLICY);
      if (!policy) {
        const e = new Error(`The policy "${LLM_POLICY}" was not found in ${SCENARIOS_DIR}.`);
        e.code = 'not_found';
        throw e;
      }
      sendJson(res, 202, await launchUnderPolicy(policy, 'llm-agent', 'llm task',
        () => runTask(path.join(SCENARIOS_DIR, policy.file), body && body.task, 'llm-agent', runnerOpts())));
    } catch (err) {
      sendLaunchError(res, err);
    }
    return true;
  }

  return false;
}

function sendStaticFile(req, res, filePath) {
  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      sendPlain(res, 404, `not found: ${req.url}\n`);
      return;
    }
    const headers = {
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': stats.size,
    };
    // Vite emits hashed filenames in /assets, so they're safe to cache hard.
    // index.html must always be re-fetched so a rebuild is picked up.
    if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    } else {
      headers['Cache-Control'] = 'no-cache';
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

function handleHttpRequest(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    sendPlain(res, 400, 'bad request\n');
    return;
  }

  // /api/* — JSON endpoints (policies, scenarios, agents, healthz).
  // These must be dispatched before the GET-only static check so POST/PUT/
  // DELETE work. handleApiRequest answers itself; if it returns false we
  // fall through with a 404.
  if (urlPath.startsWith('/api/')) {
    handleApiRequest(req, res, urlPath).then((handled) => {
      if (!handled) sendJson(res, 404, { error: 'not_found', path: urlPath });
    }).catch((err) => {
      warn(`API handler crashed: ${err.stack || err.message}`);
      try { sendJson(res, 500, { error: 'internal', message: err.message }); } catch (_) {}
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendPlain(res, 405, 'method not allowed\n');
    return;
  }

  if (!SERVE_STATIC) {
    // Relay-only mode — just answer with a friendly hint so curl/wget on the
    // port get something readable instead of a hang.
    sendPlain(
      res,
      200,
      'P5 viewer relay (WebSocket only on this port).\n' +
        'Set SERVE_STATIC=1 — or run viewer/scripts/start-viewer.sh — to also serve the dashboard here.\n',
    );
    return;
  }

  // Viewer pages such as /runs/abc have no file of their own; the app reads
  // the URL. Anything with an extension is a real file and may 404.
  if (path.extname(urlPath) === '') urlPath = '/index.html';

  // Resolve and confirm the result is inside DIST_ROOT — refuse traversal.
  const resolved = path.resolve(DIST_ROOT, '.' + urlPath);
  if (resolved !== DIST_ROOT && !resolved.startsWith(DIST_ROOT + path.sep)) {
    sendPlain(res, 403, 'forbidden\n');
    return;
  }

  // If dist hasn't been built, fail loud rather than silently 404 every asset.
  fs.access(DIST_ROOT, fs.constants.R_OK, (distErr) => {
    if (distErr) {
      sendPlain(
        res,
        503,
        'dashboard build not found (viewer/viewer-app/dist).\n' +
          'Run viewer/scripts/start-viewer.sh to build and serve.\n',
      );
      return;
    }
    sendStaticFile(req, res, resolved);
  });
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket server — share one TCP port. ws attaches via { server }
// and intercepts only Upgrade requests, leaving plain GETs to handleHttpRequest.
// ---------------------------------------------------------------------------
const httpServer = http.createServer(handleHttpRequest);
const wss = new WebSocketServer({ server: httpServer, maxPayload: WS_MAX_PAYLOAD });

httpServer.on('listening', () => {
  log(`WebSocket relay listening on ws://${HOST}:${PORT}`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
    warn(`HOST=${HOST} binds non-loopback — kernel events are exposed to anything that can reach this port. Set VIEWER_TOKEN to require sender authentication.`);
  }
  if (SERVE_STATIC) {
    log(`serving dashboard at http://${HOST}:${PORT}  (dist: ${DIST_ROOT})`);
  } else {
    log('static dashboard: disabled (set SERVE_STATIC=1 to enable)');
  }
  log(`mock events: ${MOCK_ENABLED ? 'ENABLED (every ' + MOCK_INTERVAL_MS + 'ms)' : 'disabled'}`);
  log(`sender auth: ${VIEWER_TOKEN ? 'required (VIEWER_TOKEN set)' : 'disabled (set VIEWER_TOKEN to require)'}`);
});

httpServer.on('error', (err) => {
  warn('server error:', err.message);
});

wss.on('error', (err) => {
  warn('ws server error:', err.message);
});

wss.on('connection', (ws, req) => {
  const client = {
    id: nextClientId++,
    ws,
    role: null,
    name: null,
    remote: req.socket.remoteAddress,
  };

  log(`connection opened: ${describe(client)} from ${client.remote}`);

  const handshakeTimer = setTimeout(() => defaultToViewer(client), HANDSHAKE_TIMEOUT_MS);

  ws.on('message', (raw) => {
    const text = raw.toString();

    // First message must be the handshake.
    if (!client.role) {
      clearTimeout(handshakeTimer);
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        warn(`bad handshake JSON from ${describe(client)}: ${err.message} — defaulting to viewer`);
        addViewer(client);
        return;
      }
      handleHandshake(client, parsed);
      // handleHandshake closes the socket on auth failure; the close event
      // will run removeClient. Nothing else to do here.
      return;
    }

    // After handshake: only senders push events; viewers shouldn't be sending.
    if (client.role === 'viewer') {
      warn(`ignoring message from viewer ${describe(client)} (viewers are read-only)`);
      return;
    }

    // Validate the JSON before relaying so we don't poison the viewer feed.
    let event;
    try {
      event = JSON.parse(text);
    } catch (err) {
      warn(`bad event JSON from ${describe(client)}: ${err.message} — dropping`);
      return;
    }
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
      warn(`event from ${describe(client)} missing 'type' field — dropping`);
      return;
    }

    if (event.type === 'daemon_status') {
      setDaemonStatus(event.data && event.data.connected ? 'connected' : 'offline', client);
      return;
    }

    if (analyser) analyser.observe(event);
    broadcastToViewers(text, client);
  });

  ws.on('close', (code, reason) => {
    clearTimeout(handshakeTimer);
    removeClient(client);
    const reasonStr = reason && reason.length ? ` reason="${reason.toString()}"` : '';
    log(
      `connection closed: ${describe(client)} code=${code}${reasonStr} ` +
        `(${senders.size} sender(s), ${viewers.size} viewer(s) remaining)`
    );
  });

  ws.on('error', (err) => {
    warn(`socket error on ${describe(client)}: ${err.message}`);
  });
});

httpServer.listen(PORT, HOST);


// Optional mock event emitter so the pipeline can be tested without P2/P4.
// Plays a scripted demo session in order, then pauses and repeats.
function startMockEmitter() {
  const fakeClient = { id: 0, role: 'sender', name: 'mock-emitter', ws: null };

  // The same scripted run the app ships as its example, so the two can't drift.
  const SCRIPT = require('../viewer-app/src/data/demoRun.json').events
    .map((event) => [event.ts * 1000, { agent: 'demo-agent', ...event }]);

  const REPEAT_PAUSE_MS = 6000; // pause between sessions

  function runSession() {
    const sessionId = `demo-agent-${Math.random().toString(36).slice(2, 8)}`;
    log(`mock: starting demo session ${sessionId}`);

    for (const [delay, template] of SCRIPT) {
      setTimeout(() => {
        const event = { ...template, ts: Date.now() / 1000, session_id: sessionId };
        broadcastToViewers(JSON.stringify(event), fakeClient);
      }, delay);
    }

    const lastDelay = SCRIPT[SCRIPT.length - 1][0];
    setTimeout(runSession, lastDelay + REPEAT_PAUSE_MS);
  }

  runSession();
}

if (MOCK_ENABLED) startMockEmitter();

function shutdown(signal) {
  log(`received ${signal}, closing server...`);
  wss.close();
  httpServer.close(() => {
    log('server closed, goodbye');
    process.exit(0);
  });
  // Hard exit if clients block close.
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
