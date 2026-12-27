// The policy list, shared by every screen that needs it.

import { useEffect, useSyncExternalStore } from 'react';
import { fetchPolicies } from './api.js';
import { SAMPLE_POLICIES } from './samplePolicies.js';

let state = { status: 'idle', policies: [], error: '' }; // idle | loading | ready | sample | error
const listeners = new Set();
const set = (next) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };

export async function loadPolicies() {
  if (state.status === 'idle') set({ status: 'loading' });
  try {
    const policies = await fetchPolicies();
    set({ status: 'ready', error: '', policies: policies.sort((a, b) => a.id - b.id) });
  } catch (err) {
    if (err.unreachable) set({ status: 'sample', error: err.message, policies: SAMPLE_POLICIES });
    else set({ status: 'error', error: err.message, policies: [] });
  }
}

export function usePolicies() {
  const value = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
  useEffect(() => { loadPolicies(); }, []);
  return value;
}
