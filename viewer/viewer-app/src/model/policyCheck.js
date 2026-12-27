// Checks policy rules line by line before they are saved.
//
// The rules match what the daemon accepts and what the kernel can enforce:
// internal/manifest/validate.go, ParseHost in internal/policy/policy.go, and
// has_prefix in bpf/common.h. The daemon still has the final say.

import { CAPABILITIES } from './events.js';

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const MAX_PATH_LENGTH = 255;

export const toLines = (list) => (list || []).join('\n');
const did = (s) => `Did you mean ${s}?`;

export const FIELDS = {
  allowed_hosts: { noun: 'host', limit: 64, check: checkHost },
  allowed_paths: { noun: 'path', limit: 64, check: checkPath },
  allowed_bins: { noun: 'program', limit: 32, check: checkProgram },
  forbidden_caps: { noun: 'capability', nouns: 'capabilities', limit: 41, check: checkCapability },
};

// → { values, errors: [{ line, message }] }
export function checkField(field, text) {
  const { check, limit, nouns, noun } = FIELDS[field];
  const values = [];
  const errors = [];
  const seen = new Map();
  text.split('\n').forEach((raw, i) => {
    const value = raw.trim();
    if (value === '') return;
    const problem = seen.has(value) ? `is already on line ${seen.get(value)}.` : check(value);
    if (problem) errors.push({ line: i + 1, message: `Line ${i + 1}: ${value} ${problem}` });
    if (!seen.has(value)) seen.set(value, i + 1);
    values.push(value);
  });
  if (values.length > limit) {
    errors.push({ line: limit + 1, message: `The kernel can hold ${limit} ${nouns || `${noun}s`}. Remove ${values.length - limit}.` });
  }
  return { values, errors };
}

function ipv4(s) {
  const parts = s.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) < 256)) return null;
  return parts.map(Number);
}

function checkHost(value) {
  const url = /^[a-z][a-z0-9+.-]*:\/\/([^/]+)/i.exec(value);
  if (url) {
    const port = /^http:/i.test(value) ? 80 : 443;
    return `is a web address, not a host. ${did(/:\d+$/.test(url[1]) ? url[1] : `${url[1]}:${port}`)}`;
  }
  if (/\s/.test(value)) return 'contains a space. Put each host on its own line.';
  if (value.startsWith('[') || (value.match(/:/g) || []).length > 1) {
    return 'is an IPv6 address. The kernel can only enforce IPv4.';
  }
  const [, host, port] = /^(.*?)(?::([^:]*))?$/.exec(value);
  if (port !== undefined && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
    return 'has an invalid port. Use a number from 1 to 65535.';
  }
  const suffix = port === undefined ? '' : `:${port}`;
  if (host === '') return 'has no host before the port.';
  if (host.includes('*')) return 'uses a wildcard, which the kernel can\'t match. List each host.';

  if (host.includes('/')) {
    const [address, bits, extra] = host.split('/');
    if (extra !== undefined || !/^\d+$/.test(bits) || Number(bits) > 32) {
      return /^\d+(\.\d+)*$/.test(address)
        ? 'is not a valid range. Use a size from 0 to 32, such as 10.0.0.0/8.'
        : `is not a host. ${did(`${address}${suffix}`)}`;
    }
    if (/^\d+(\.\d+){0,2}\.?$/.test(address)) {
      const parts = address.split('.').filter(Boolean);
      while (parts.length < 4) parts.push('0');
      const fixed = ipv4(parts.join('.'));
      return `is not a full range.${fixed ? ` ${did(`${network(fixed, Number(bits))}/${bits}${suffix}`)}` : ''}`;
    }
    const ip = ipv4(address);
    if (!ip) return 'is not a valid range. A range needs an IP address, such as 10.0.0.0/8.';
    const base = network(ip, Number(bits));
    return base === ip.join('.') ? null : `starts partway through a range. ${did(`${base}/${bits}${suffix}`)}`;
  }

  if (/^[\d.]+$/.test(host)) return ipv4(host) ? null : 'is not a full IP address.';
  if (host.length > 253 || !host.split('.').every((l) => LABEL.test(l))) return 'is not a valid host name.';
  return null;
}

function network(ip, bits) {
  return ip.map((octet, i) => {
    const keep = Math.max(0, Math.min(8, bits - i * 8));
    return octet - (octet % 2 ** (8 - keep));
  }).join('.');
}

function checkAbsolute(value) {
  if (!value.startsWith('/')) {
    return value.startsWith('~') ? 'uses ~, which the kernel doesn\'t expand. Write the full path.'
      : `is not a full path. ${did(`/${value.replace(/^\.?\//, '')}`)}`;
  }
  if (new TextEncoder().encode(value).length > MAX_PATH_LENGTH) return `is longer than ${MAX_PATH_LENGTH} characters.`;
  return null;
}

function checkPath(value) {
  const problem = checkAbsolute(value);
  if (problem) return problem;
  // The kernel compares characters one by one, so a "*" only matches a "*".
  const wild = value.search(/[*?[\]]/);
  if (wild === -1) return null;
  return `uses a wildcard, which the kernel can't match. ${did(value.slice(0, wild) || '/')}`;
}

function checkProgram(value) {
  return checkAbsolute(value);
}

function checkCapability(value) {
  if (CAPABILITIES.includes(value)) return null;
  const upper = value.toUpperCase().replace(/[\s-]+/g, '_');
  const full = upper.startsWith('CAP_') ? upper : `CAP_${upper}`;
  const best = CAPABILITIES.map((c) => [distance(full, c), c]).sort((a, b) => a[0] - b[0])[0];
  return `is not a Linux capability.${best[0] <= 3 ? ` ${did(best[1])}` : ''}`;
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export function checkName(name, taken = []) {
  if (name.trim() === '') return 'Enter a name.';
  if (!/^[a-z0-9-]{1,63}$/.test(name)) return 'Use lowercase letters, numbers and hyphens, up to 63 characters.';
  return taken.includes(name) ? `There is already a policy named ${name}.` : null;
}

// "4 hosts" for the policy list: the rule that says most about the policy.
export function headline(policy) {
  const n = (list, one, many = `${one}s`) => `${list.length} ${list.length === 1 ? one : many}`;
  const { allowed_hosts: hosts = [], allowed_paths: paths = [], allowed_bins: bins = [], forbidden_caps: caps = [] } = policy;
  if (caps.length) return n(caps, 'capability', 'capabilities');
  if (paths.length > 1) return n(paths, 'path');
  if (bins.length > 3) return n(bins, 'program');
  if (hosts.length) return n(hosts, 'host');
  return 'No hosts';
}
