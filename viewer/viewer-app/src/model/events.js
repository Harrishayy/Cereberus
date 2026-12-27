// Turns every sender's event format into one shape.
//
// Three senders reach the viewer: the daemon (through viewer/server/bridge.js),
// the LLM agent (orchestrator/run_llm_agent.py) and the orchestrator library.
// They use different names for the same things, so nothing outside this file
// should read a raw event.

const AF_INET6 = 10;

// Linux capabilities by bit number, for turning a mask into names.
export const CAPABILITIES = [
  'CAP_CHOWN', 'CAP_DAC_OVERRIDE', 'CAP_DAC_READ_SEARCH', 'CAP_FOWNER', 'CAP_FSETID',
  'CAP_KILL', 'CAP_SETGID', 'CAP_SETUID', 'CAP_SETPCAP', 'CAP_LINUX_IMMUTABLE',
  'CAP_NET_BIND_SERVICE', 'CAP_NET_BROADCAST', 'CAP_NET_ADMIN', 'CAP_NET_RAW', 'CAP_IPC_LOCK',
  'CAP_IPC_OWNER', 'CAP_SYS_MODULE', 'CAP_SYS_RAWIO', 'CAP_SYS_CHROOT', 'CAP_SYS_PTRACE',
  'CAP_SYS_PACCT', 'CAP_SYS_ADMIN', 'CAP_SYS_BOOT', 'CAP_SYS_NICE', 'CAP_SYS_RESOURCE',
  'CAP_SYS_TIME', 'CAP_SYS_TTY_CONFIG', 'CAP_MKNOD', 'CAP_LEASE', 'CAP_AUDIT_WRITE',
  'CAP_AUDIT_CONTROL', 'CAP_SETFCAP', 'CAP_MAC_OVERRIDE', 'CAP_MAC_ADMIN', 'CAP_SYSLOG',
  'CAP_WAKE_ALARM', 'CAP_BLOCK_SUSPEND', 'CAP_AUDIT_READ', 'CAP_PERFMON', 'CAP_BPF',
  'CAP_CHECKPOINT_RESTORE',
];

const SIMPLE_TYPES = {
  session_start: 'start',
  user_input: 'task',
  stdout: 'log',
  stderr: 'log',
  tool_call: 'call',
  tool_result: 'result',
  agent_output: 'answer',
  stopped: 'end',
  crashed: 'end',
  connect_attempt: 'attempt',
  security_analysis: 'summary',
};

const PILLARS = { connect: 'net', net: 'net', file: 'file', exec: 'exec', cred: 'cred' };
const VERDICTS = new Set(['allow', 'deny', 'audit']);

const text = (v) => (typeof v === 'string' ? v : '');
const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function normalise(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') return null;
  const ts = number(raw.ts);
  if (ts === undefined) return null;
  const data = raw.data && typeof raw.data === 'object' ? raw.data : {};
  const event = {
    raw,
    ts,
    agent: text(raw.agent) || 'unknown agent',
    agentId: text(raw.agent_id) || null,
    sessionId: text(raw.session_id) || null,
    type: SIMPLE_TYPES[raw.type],
    fromDaemon: data.source === 'daemon',
  };

  switch (event.type) {
    case 'start':
      return {
        ...event,
        launchMode: text(data.launch_mode) || null,
        pid: number(data.pid),
        mode: text(data.policy?.mode) || text(data.mode) || null,
        policy: readPolicy(data),
      };
    case 'task':
    case 'answer':
      return { ...event, text: text(data.text) || text(data.prompt) };
    case 'log':
      return { ...event, line: text(data.line) };
    case 'call':
      return {
        ...event,
        tool: text(data.tool) || 'tool call',
        args: data.args && typeof data.args === 'object' ? data.args : {},
        resolvedIps: Array.isArray(data.resolved_ips) ? data.resolved_ips.map(String) : [],
      };
    case 'result':
      return {
        ...event,
        tool: text(data.tool) || 'tool call',
        // Older agents send no `ok`. Unknown is not the same as failed.
        ok: typeof data.ok === 'boolean' ? data.ok : null,
        status: number(data.status_code),
        chars: number(data.chars),
        error: text(data.error),
      };
    case 'end':
      return {
        ...event,
        crashed: raw.type === 'crashed',
        exitCode: number(data.exit_code),
        reason: text(data.reason) || text(data.error),
      };
    case 'summary':
      return { ...event, text: text(data.summary) };
    case 'attempt':
      return { ...event, ...readTarget('net', data) };
    default:
      return readKernel(event, raw.type, data);
  }
}

// The rules a run started with. The relay sends a full snapshot; the
// orchestrator sends only hosts and mode.
function readPolicy(data) {
  const p = data.policy;
  const list = (v) => (Array.isArray(v) ? v.map(String) : undefined);
  if (p && typeof p === 'object') {
    return {
      id: number(p.id),
      name: text(p.name) || null,
      hosts: list(p.allowed_hosts),
      paths: list(p.allowed_paths),
      programs: list(p.allowed_bins),
      capabilities: list(p.forbidden_caps),
      denyCleartext: !!p.deny_cleartext_egress,
    };
  }
  const hosts = list(data.allowed_hosts);
  return hosts ? { id: undefined, name: null, hosts } : null;
}

function readKernel(event, rawType, data) {
  const m = /^(connect|net|file|exec|cred)_(allowed|blocked)$/.exec(rawType);
  if (!m) return null;
  const pillar = PILLARS[m[1]];
  // `verdict` is what the kernel said. The type name is only a summary of it,
  // and files `audit` under "allowed".
  const verdict = VERDICTS.has(data.verdict) ? data.verdict : (m[2] === 'blocked' ? 'deny' : 'allow');
  return {
    ...event,
    type: 'kernel',
    verdict,
    kind: text(data.kind) || (m[1] === 'connect' ? 'net.connect' : ''),
    reasonCode: text(data.reason_code),
    reason: text(data.reason),
    matchedRule: text(data.matched_rule),
    ...readTarget(pillar, data),
  };
}

function readTarget(pillar, data) {
  const target = {
    pillar,
    comm: text(data.comm),
    pid: number(data.pid),
    target: text(data.target) || text(data.hostname),
  };
  if (pillar === 'net') {
    target.ip = text(data.dst_ip);
    target.port = number(data.dst_port) || undefined;
    target.ipv6 = data.family === AF_INET6 || target.ip.includes(':');
    const address = target.port ? `${target.ip}:${target.port}` : target.ip;
    // The bridge repeats the address in `hostname`. Only a real name counts.
    const name = text(data.hostname);
    target.host = name && name !== address && name !== target.ip ? name : '';
    target.target = address || target.target;
  } else if (pillar === 'file') {
    target.path = text(data.path) || target.target;
  } else if (pillar === 'exec') {
    target.path = text(data.filename) || target.target;
  } else if (number(data.cap_effective) !== undefined) {
    target.capabilities = capabilityNames(data.cap_effective);
  }
  return target;
}

export function capabilityNames(mask) {
  // Bits above 31 are lost by JavaScript's bitwise operators.
  return CAPABILITIES.filter((_, bit) => Math.floor(mask / 2 ** bit) % 2 === 1);
}

// Could the kernel have blocked this? Some checks are only ever recorded:
// program starts, UDP sends, IPv6 connections and files with no known path.
function isEnforceable(e) {
  switch (e.kind) {
    case 'net.connect': return !e.ipv6;
    case 'file.open': return !!e.path;
    case 'exec.bprm': return true;
    default: return e.kind.startsWith('creds.');
  }
}

// 'blocked' | 'allowed' | 'would-block' | 'recorded'
export function outcomeOf(e, mode) {
  if (e.verdict === 'deny') return 'blocked';
  if (e.verdict === 'allow') return 'allowed';
  return mode === 'audit' && isEnforceable(e) ? 'would-block' : 'recorded';
}
