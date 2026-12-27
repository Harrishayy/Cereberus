// Decides which tool call caused a kernel check.
//
// The rule: the call must name the target, or the call's own address lookup
// must contain it. Being close in time is never enough, because blaming the
// wrong step is worse than saying "No matching step".

// Events come from two processes on one machine, so allow a little disorder.
const CLOCK_SLACK_S = 0.05;

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
  return out;
}

const DEFAULT_PORTS = { 'http:': 80, 'https:': 443 };

export function urlsIn(args) {
  const found = [];
  for (const s of strings(args)) {
    for (const [match] of s.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      try {
        const url = new URL(match);
        found.push({
          host: url.hostname.toLowerCase(),
          port: Number(url.port) || DEFAULT_PORTS[url.protocol],
          href: match,
        });
      } catch { /* not a URL after all */ }
    }
  }
  return found;
}

// `needle` as a whole name, so "evil.com" is not found inside "notevil.com"
// and "/etc" is not found inside "/etc/shadow".
function containsWhole(haystack, needle) {
  const edge = (c) => c === undefined || !/[\w.\-/]/.test(c);
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) {
    if (edge(haystack[i - 1]) && edge(haystack[i + needle.length])) return true;
  }
  return false;
}

export function matches(call, check) {
  if (check.pillar === 'net') {
    const urls = urlsIn(call.args);
    const names = [check.host, check.ip].filter(Boolean).map((n) => n.toLowerCase());
    const samePort = (u) => check.port === undefined || u.port === check.port;
    if (urls.some((u) => names.includes(u.host) && samePort(u))) return true;
    if (check.ip && check.port !== undefined && call.resolvedIps.includes(check.ip)
        && urls.some((u) => u.port === check.port)) return true;
    // Tools that take a bare host rather than a URL.
    return urls.length === 0
      && strings(call.args).some((s) => names.some((n) => containsWhole(s.toLowerCase(), n)
        || (check.port !== undefined && containsWhole(s.toLowerCase(), `${n}:${check.port}`))));
  }
  if (!check.path || check.path === '/') return false;
  return strings(call.args).some((s) => containsWhole(s, check.path));
}

// Map of check id → call. If several calls match, the latest one that had
// already started wins.
export function linkChecks(events) {
  const links = new Map();
  const calls = events.filter((e) => e.type === 'call').sort((a, b) => a.ts - b.ts);
  if (calls.length === 0) return links;
  for (const check of events) {
    if (check.type !== 'kernel' && check.type !== 'attempt') continue;
    for (let i = calls.length - 1; i >= 0; i--) {
      if (calls[i].ts > check.ts + CLOCK_SLACK_S) continue;
      if (matches(calls[i], check)) { links.set(check.id, calls[i]); break; }
    }
  }
  return links;
}
