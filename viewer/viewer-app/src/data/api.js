// The relay's REST API. Every failure becomes an Error whose message can be
// shown as it is.

async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw Object.assign(new Error("Can't reach the relay. Check that it is running."), { unreachable: true });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    // A dev server or proxy with nothing behind it answers without JSON.
    throw Object.assign(
      new Error(data?.message || `The server answered with an error (${res.status}).`),
      { unreachable: data === null },
    );
  }
  return data;
}

export const fetchPolicies = () => request('/api/policies');
export const nextPolicyId = () => request('/api/policies/next-id').then((r) => r.id);
export const createPolicy = (policy) => request('/api/policies', { method: 'POST', body: policy });
export const updatePolicy = (id, policy) => request(`/api/policies/${id}`, { method: 'PUT', body: policy });

// Both start a real agent and resolve to { agent_id, name }.
export const runPolicy = (id) => request(`/api/policies/${id}/run`, { method: 'POST' });
export const runTask = (task) => request('/api/llm/run', { method: 'POST', body: { task } });
