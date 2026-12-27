// =============================================================================
// Agent Sandbox — file-backed policy store for the dashboard's PolicyView.
//
// The v2 dashboard's PolicyView/PolicyDialog (originally written for a
// REST-y `/api/policies` daemon endpoint that doesn't exist on our daemon)
// is wired against the playground YAML manifests instead. Each manifest is
// "a policy"; CRUD on /api/policies maps to writing/rewriting/deleting
// files under examples/playground/.
//
// Why files-on-disk instead of an in-memory store: the same files are also
// the input to scenario runs (agentctl run -f <yaml>), so a policy edit is
// immediately visible the next time the user clicks "run" — no separate
// reconciliation step. The daemon is the source of truth for what's
// enforced; this store is the source of truth for what's *configured*.
//
// Policy id mapping:
//   Filenames are normalized to "<id>-<slug>.yaml". The numeric id at the
//   front is what the UI sees. New policies allocate the next free id.
//   Pre-existing files that don't follow the pattern (e.g. test-it.sh)
//   are skipped so we don't surface them as policies.
// =============================================================================

'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const {
  parseManifest, summarizePermissions, stripComment, parseScalar,
} = require('./manifest');

// Filenames that look like a policy stem: <id>-<slug>.yaml or .yml.
// Captures the leading id and the slug (everything after the dash).
const POLICY_FILE_RE = /^(\d+)-([a-zA-Z0-9_-]+)\.(ya?ml)$/;

// Default command we drop into newly-created policies so that hitting "Run"
// after a fresh "Create" actually exercises the kernel pillars and produces
// visible events. Probes net, file, and exec; designed to fail loudly under
// a tight allow-list and to pass under a permissive one.
const DEFAULT_COMMAND = [
  '/bin/sh',
  '-c',
  [
    'echo "[probe] starting (will try net + file + exec) ..."',
    '/bin/echo "[probe] /bin/echo allowed"',
    'python3 -c \'',
    'import socket',
    'try:',
    '    socket.create_connection(("1.1.1.1", 80), timeout=3).close()',
    '    print("[probe] connect 1.1.1.1:80 OK")',
    'except OSError as e:',
    '    print(f"[probe] connect 1.1.1.1:80 BLOCKED errno={e.errno}")',
    'try:',
    '    open("/etc/hostname").read()',
    '    print("[probe] read /etc/hostname OK")',
    'except OSError as e:',
    '    print(f"[probe] read /etc/hostname BLOCKED errno={e.errno}")',
    '\'',
    'echo "[probe] done"',
  ].join('\n'),
];

// The daemon's own rule for manifest names (internal/manifest/validate.go).
const NAME_RE = /^[a-z0-9-]{1,63}$/;
const LIST_KEYS = ['allowed_hosts', 'allowed_paths', 'allowed_bins', 'forbidden_caps'];

class PolicyStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PolicyStoreError';
    this.code = code; // 'not_found' | 'invalid' | 'conflict' | 'io'
  }
}

// Internal: enumerate every file in playgroundDir that matches the policy
// pattern, return {id, name, file} for each, sorted by id ascending.
async function listEntries(playgroundDir) {
  let names;
  try {
    names = await fs.readdir(playgroundDir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new PolicyStoreError('io', `read playground dir: ${err.message}`);
  }
  const entries = [];
  for (const name of names) {
    const m = POLICY_FILE_RE.exec(name);
    if (!m) continue;
    entries.push({
      id: Number(m[1]),
      name: m[2],
      file: path.join(playgroundDir, name),
    });
  }
  entries.sort((a, b) => a.id - b.id);
  return entries;
}

// Read one entry from disk and project it into the API shape the v2 UI
// consumes. Returns null on read/parse error so listAll can keep going.
async function readEntry(entry) {
  let text;
  try {
    text = await fs.readFile(entry.file, 'utf8');
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = parseManifest(text);
  } catch {
    // Manifest is broken on disk — surface the raw text so the UI can
    // still let the user fix it via the dialog.
    return {
      id: entry.id,
      name: entry.name,
      file: path.basename(entry.file),
      mode: 'enforce',
      allowed_hosts: [], allowed_paths: [], allowed_bins: [], forbidden_caps: [],
      command: [],
      description: '',
      raw: text,
      parse_error: 'manifest parse failed; edit and save to repair',
      permissions: null,
    };
  }
  return {
    id: entry.id,
    name: entry.name, // file slug (kebab); UI uses parsed.name as display label
    display_name: parsed.name || entry.name,
    file: path.basename(entry.file),
    mode: parsed.mode || 'enforce',
    description: parsed.description || '',
    allowed_hosts: parsed.allowed_hosts || [],
    allowed_paths: parsed.allowed_paths || [],
    allowed_bins: parsed.allowed_bins || [],
    forbidden_caps: parsed.forbidden_caps || [],
    deny_cleartext_egress: !!parsed.deny_cleartext_egress,
    command: parsed.command || [],
    permissions: summarizePermissions(parsed),
  };
}

async function listAll(playgroundDir) {
  const entries = await listEntries(playgroundDir);
  const out = [];
  for (const entry of entries) {
    const policy = await readEntry(entry);
    if (policy) out.push(policy);
  }
  return out;
}

async function getById(id, playgroundDir) {
  if (!Number.isInteger(id) || id < 1) {
    throw new PolicyStoreError('invalid', 'id must be a positive integer');
  }
  const entries = await listEntries(playgroundDir);
  const match = entries.find((e) => e.id === id);
  if (!match) throw new PolicyStoreError('not_found', `policy id=${id} not found`);
  const policy = await readEntry(match);
  if (!policy) throw new PolicyStoreError('io', `could not read policy id=${id}`);
  return policy;
}

// Render a policy object back out to a YAML string. Format-stable so a
// round-trip through the dashboard doesn't churn the file unnecessarily.
function renderYaml(policy) {
  const lines = [];
  lines.push('# Generated/edited by the viewer dashboard. Hand-edits welcome.');
  lines.push(`name: ${yamlScalar(policy.display_name || policy.name || 'unnamed')}`);
  if (policy.description) lines.push(`description: ${yamlScalar(policy.description)}`);
  lines.push(`mode: ${policy.mode || 'enforce'}`);
  if (policy.deny_cleartext_egress) {
    lines.push('deny_cleartext_egress: true');
  }

  const cmd = Array.isArray(policy.command) && policy.command.length > 0
    ? policy.command
    : DEFAULT_COMMAND;
  lines.push('command:');
  for (let i = 0; i < cmd.length; i++) {
    const s = String(cmd[i]);
    if (s.includes('\n')) {
      // Multi-line content → block scalar. The parser drops these on
      // re-read, but the agent's shell still sees them when run.
      lines.push('  - |');
      for (const ln of s.split('\n')) lines.push(`    ${ln}`);
    } else {
      lines.push(`  - ${yamlScalar(s)}`);
    }
  }

  for (const [key, list] of [
    ['allowed_hosts',  policy.allowed_hosts],
    ['allowed_paths',  policy.allowed_paths],
    ['allowed_bins',   policy.allowed_bins],
    ['forbidden_caps', policy.forbidden_caps],
  ]) {
    const arr = Array.isArray(list) ? list : [];
    if (arr.length === 0) {
      lines.push(`${key}: []`);
    } else {
      lines.push(`${key}:`);
      for (const item of arr) lines.push(`  - ${yamlScalar(String(item))}`);
    }
  }
  return lines.join('\n') + '\n';
}

// Quote a scalar only when the YAML reader would otherwise misinterpret it.
// We err on the side of quoting whenever the string contains a colon, hash,
// or starts with characters YAML treats specially.
function yamlScalar(s) {
  if (s === '') return '""';
  if (/[:#"'\\]/.test(s) || /^[!&*?|>%@`-]/.test(s) || /^\s|\s$/.test(s)) {
    // Escape backslashes + double quotes, wrap in double quotes.
    const escaped = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return s;
}

// Reject anything that would change the meaning of the YAML around it. A
// newline inside a list entry could otherwise add a whole new key.
function validateRules(policy) {
  if (!policy || typeof policy !== 'object') {
    throw new PolicyStoreError('invalid', 'policy body must be an object');
  }
  if (policy.mode !== undefined && policy.mode !== 'audit' && policy.mode !== 'enforce') {
    throw new PolicyStoreError('invalid', 'mode must be "audit" or "enforce"');
  }
  for (const key of LIST_KEYS) {
    const list = policy[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new PolicyStoreError('invalid', `${key} must be a list`);
    for (const item of list) {
      // eslint-disable-next-line no-control-regex
      if (typeof item !== 'string' || item.trim() === '' || /[\x00-\x1f]/.test(item)) {
        throw new PolicyStoreError('invalid', `${key} has an entry that is empty or contains a line break`);
      }
    }
  }
}

function validateForCreate(policy) {
  validateRules(policy);
  const id = Number(policy.id);
  if (!Number.isInteger(id) || id < 1) {
    throw new PolicyStoreError('invalid', 'id must be a positive integer');
  }
  if (typeof policy.name !== 'string' || !NAME_RE.test(policy.name)) {
    throw new PolicyStoreError('invalid',
      'name must be 1 to 63 characters: lowercase letters, digits and "-"');
  }
}

async function create(policy, playgroundDir) {
  validateForCreate(policy);
  const entries = await listEntries(playgroundDir);
  if (entries.some((e) => e.id === policy.id)) {
    throw new PolicyStoreError('conflict', `id=${policy.id} already exists`);
  }
  const file = path.join(playgroundDir, `${policy.id}-${policy.name}.yaml`);
  const yaml = renderYaml({ ...policy, display_name: policy.display_name || policy.name });
  await fs.writeFile(file, yaml, 'utf8');
  return getById(policy.id, playgroundDir);
}

// ---------------------------------------------------------------------------
// Editing in place.
//
// parseManifest deliberately skips block scalars, so a parsed manifest has
// lost the script inside `command:`. Rendering one back to disk would delete
// that script. Edits therefore replace only the top-level keys that changed
// and leave every other byte of the file alone.
// ---------------------------------------------------------------------------

// Line range [start, end) of a top-level key, or null. Comments and blank
// lines before the next key belong to that next key.
function findBlock(lines, key) {
  const start = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (start === -1) return null;
  let end = start + 1;
  let last = start + 1;
  while (end < lines.length && !/^\S/.test(lines[end])) {
    end += 1;
    if (lines[end - 1].trim() !== '') last = end;
  }
  return { start, end: last };
}

function replaceBlock(lines, key, rendered) {
  const at = findBlock(lines, key);
  if (!at && rendered.length === 0) return lines;
  if (at) return [...lines.slice(0, at.start), ...rendered, ...lines.slice(at.end)];
  // A new key goes straight after `mode` or `name`, or at the end.
  const anchor = findBlock(lines, 'mode') || findBlock(lines, 'name');
  const pos = anchor ? anchor.end : lines.length;
  return [...lines.slice(0, pos), ...rendered, ...lines.slice(pos)];
}

// Render a list, keeping existing lines (and their comments) for the entries
// that are still wanted.
function renderList(lines, key, wanted) {
  if (wanted.length === 0) return [`${key}: []`];
  const at = findBlock(lines, key);
  const kept = [];
  const seen = [];
  if (at) {
    for (const line of lines.slice(at.start + 1, at.end)) {
      const m = /^\s+- (.*)$/.exec(stripComment(line).trimEnd());
      if (!m) { kept.push(line); continue; }
      const value = String(parseScalar(m[1]));
      if (wanted.includes(value) && !seen.includes(value)) {
        kept.push(line);
        seen.push(value);
      }
    }
  }
  const added = wanted.filter((v) => !seen.includes(v));
  const order = [...seen, ...added];
  if (order.some((v, i) => v !== wanted[i])) {
    return [`${key}:`, ...wanted.map((v) => `  - ${yamlScalar(v)}`)];
  }
  return [`${key}:`, ...kept, ...added.map((v) => `  - ${yamlScalar(v)}`)];
}

function sameList(a, b) {
  return a.length === b.length && a.every((v, i) => String(v) === String(b[i]));
}

function applyEdits(text, policy) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  let current = {};
  try { current = parseManifest(lines.join('\n')); } catch { /* repair below */ }

  if (policy.mode && policy.mode !== (current.mode || 'enforce')) {
    lines = replaceBlock(lines, 'mode', [`mode: ${policy.mode}`]);
  }
  if (policy.deny_cleartext_egress !== undefined &&
      !!policy.deny_cleartext_egress !== !!current.deny_cleartext_egress) {
    // Off is the default, so turning it off removes the key.
    lines = replaceBlock(lines, 'deny_cleartext_egress',
      policy.deny_cleartext_egress ? ['deny_cleartext_egress: true'] : []);
  }
  for (const key of LIST_KEYS) {
    const wanted = policy[key];
    if (wanted === undefined || sameList(wanted, current[key] || [])) continue;
    lines = replaceBlock(lines, key, renderList(lines, key, wanted));
  }
  return lines.join(eol);
}

async function update(id, policy, playgroundDir) {
  if (!Number.isInteger(id) || id < 1) {
    throw new PolicyStoreError('invalid', 'id must be a positive integer');
  }
  validateRules(policy);
  const entries = await listEntries(playgroundDir);
  const match = entries.find((e) => e.id === id);
  if (!match) throw new PolicyStoreError('not_found', `policy id=${id} not found`);
  if (policy.name !== undefined && policy.name !== match.name && !NAME_RE.test(String(policy.name))) {
    throw new PolicyStoreError('invalid',
      'name must be 1 to 63 characters: lowercase letters, digits and "-"');
  }

  const before = await fs.readFile(match.file, 'utf8');
  const after = applyEdits(before, policy);
  if (after !== before) await fs.writeFile(match.file, after, 'utf8');

  // Rename only on a real name change, keeping the number exactly as written
  // ("01-", not "1-") so scenario names and git history stay stable.
  if (policy.name !== undefined && policy.name !== match.name) {
    const [, number, , ext] = POLICY_FILE_RE.exec(path.basename(match.file));
    await fs.rename(match.file, path.join(playgroundDir, `${number}-${policy.name}.${ext}`));
  }
  return getById(id, playgroundDir);
}

async function remove(id, playgroundDir) {
  if (!Number.isInteger(id) || id < 1) {
    throw new PolicyStoreError('invalid', 'id must be a positive integer');
  }
  const entries = await listEntries(playgroundDir);
  const match = entries.find((e) => e.id === id);
  if (!match) throw new PolicyStoreError('not_found', `policy id=${id} not found`);
  await fs.unlink(match.file);
  return { id, removed: true };
}

// nextId returns the smallest free positive integer not currently assigned
// to any policy file. Used by the UI's "create" form to pre-fill the id.
async function nextId(playgroundDir) {
  const entries = await listEntries(playgroundDir);
  const used = new Set(entries.map((e) => e.id));
  let i = 1;
  while (used.has(i)) i += 1;
  return i;
}

// Map a policy id to the agentctl-runnable scenario stem (the filename
// without extension). Used by /api/policies/:id/run to turn a policy id into
// something runner.runScenario understands.
async function scenarioStemForId(id, playgroundDir) {
  const entries = await listEntries(playgroundDir);
  const match = entries.find((e) => e.id === id);
  if (!match) throw new PolicyStoreError('not_found', `policy id=${id} not found`);
  return path.basename(match.file).replace(/\.(ya?ml)$/, '');
}

module.exports = {
  listAll,
  getById,
  create,
  update,
  remove,
  nextId,
  scenarioStemForId,
  PolicyStoreError,
  // Exported for tests + introspection.
  applyEdits,
  findBlock,
  POLICY_FILE_RE,
  NAME_RE,
  DEFAULT_COMMAND,
  renderYaml,
};
