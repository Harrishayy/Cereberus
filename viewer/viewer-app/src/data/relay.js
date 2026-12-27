// The live connection to the relay, and every run seen so far.
//
// A plain store rather than React state: events arrive far faster than
// anyone can read, so they are collected here and published in batches.

import { useSyncExternalStore } from 'react';
import { RunBook, toFile } from '../model/runs.js';
import { outcomeOf } from '../model/events.js';
import { targetOf } from '../model/wording.js';
import { loadRuns, saveRuns } from './runStore.js';
import demoFile from './demoRun.json';

const RETRY_MS = 3000;
const PUBLISH_MS = 50;
const SAVE_MS = 2000;

// The relay serves the app itself, except under Vite's dev server.
export const RELAY_URL = import.meta.env.DEV
  ? 'ws://localhost:8765'
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

const book = new RunBook();
const unsaved = new Set();
const listeners = new Set();

let socket = null;
let retryTimer = null;
let publishTimer = null;
let state = {
  connected: false,
  tried: false, // false until the first connection attempt settles
  everConnected: false,
  lostAt: null,
  daemon: 'unknown', // 'connected' | 'offline' | 'unknown'
  aiAvailable: null,
  restored: false, // saved runs have been read from the browser
  announcement: '',
  runs: [],
};

function publish(change = {}) {
  clearTimeout(publishTimer);
  publishTimer = null;
  state = { ...state, ...change, runs: book.list() };
  listeners.forEach((l) => l());
}

function publishSoon() {
  publishTimer ??= setTimeout(publish, PUBLISH_MS);
}

function onEvent(event) {
  if (event.type === 'relay_status') {
    publish({ daemon: event.data?.daemon ?? 'unknown', aiAvailable: event.data?.ai_summary_available ?? null });
    return;
  }
  const run = book.add(event, performance.now());
  if (!run) return;
  unsaved.add(run.id);
  const last = run.events.at(-1);
  if (last?.raw === event && last.type === 'kernel' && outcomeOf(last, run.mode) === 'blocked') {
    state = { ...state, announcement: `Kernel blocked ${targetOf(last, run.policy)} for ${run.agent}` };
  }
  publishSoon();
}

function connect() {
  clearTimeout(retryTimer);
  const ws = new WebSocket(RELAY_URL);
  socket = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ role: 'viewer' }));
    publish({ connected: true, tried: true, everConnected: true, lostAt: null, announcement: state.lostAt ? 'Relay connected again' : '' });
  };
  ws.onmessage = (msg) => {
    try { onEvent(JSON.parse(msg.data)); } catch { console.warn('Ignored a message that was not JSON'); }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    if (state.connected) {
      book.markLost();
      // Without the relay we no longer know anything about the daemon.
      publish({ connected: false, lostAt: Date.now() / 1000, daemon: 'unknown', announcement: 'Lost connection to the relay' });
    } else if (!state.tried) {
      publish({ tried: true, lostAt: Date.now() / 1000 });
    }
    retryTimer = setTimeout(connect, RETRY_MS);
  };
}

export function retryNow() {
  if (state.connected) return;
  if (socket) { socket.onclose = null; socket.close(); }
  connect();
}

function saveChanged() {
  const files = [...unsaved].map((id) => book.runs.get(id)).filter(Boolean).map(toFile);
  unsaved.clear();
  return saveRuns(files);
}

export async function start() {
  // Saved runs first, so events still arriving can join the run they belong to.
  for (const file of await loadRuns()) {
    try { book.load(file, { source: file.id.startsWith('import-') ? 'import' : 'live' }); } catch { /* one bad entry shouldn't stop the rest */ }
  }
  publish({ restored: true });
  connect();
  setInterval(saveChanged, SAVE_MS);
  addEventListener('pagehide', saveChanged);
}

export function importRun(file) {
  const id = `import-${Date.now().toString(36)}`;
  const run = book.load(file, { id, source: 'import' });
  unsaved.add(run.id);
  publish();
  return run.id;
}

export function useRelay() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

// ---- The run that ships with the app ---------------------------------------

export const DEMO_ID = 'example';
export const demoIsRecorded = demoFile.source === 'recorded';
let demo = null;
export function demoRun() {
  if (!demo) {
    const solo = new RunBook();
    // The server plays this file too, and adds the agent's name as it does.
    const events = demoFile.events.map((e) => ({ agent: 'demo-agent', ...e }));
    solo.load({ ...demoFile, events }, { id: DEMO_ID });
    [demo] = solo.list();
  }
  return demo;
}

export function downloadRun(run) {
  const blob = new Blob([JSON.stringify(toFile(run), null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `cerberus-${run.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
