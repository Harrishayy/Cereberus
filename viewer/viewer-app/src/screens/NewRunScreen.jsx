import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import RelayBanner from '../components/RelayBanner.jsx';
import { runPolicy, runTask } from '../data/api.js';
import { usePolicies } from '../data/policies.js';
import { DEMO_ID, demoIsRecorded, importRun } from '../data/relay.js';
import { useTitle } from '../hooks.js';
import { headline } from '../model/policyCheck.js';

const DEFAULT_TASK = 'Fetch the front page of https://example.com and summarise.';
const MAX_TASK = 4000; // the server's limit
// One test for each thing the kernel checks. Shown first if they exist.
const TESTS = {
  'network-deny': 'Blocks network connections',
  'file-deny': 'Blocks file access',
  'exec-deny': 'Blocks programs',
  'cred-deny': 'Blocks use of extra privileges',
};

export default function NewRunScreen() {
  useTitle('New run');
  const navigate = useNavigate();
  const { status, policies } = usePolicies();
  const [task, setTask] = useState(DEFAULT_TASK);
  const [busy, setBusy] = useState(null); // 'task' or a policy id
  const [error, setError] = useState(null); // { from, message }

  const launch = async (from, start) => {
    setBusy(from);
    setError(null);
    try {
      const { agent_id: agentId, name } = await start();
      if (agentId) { navigate(`/runs/${agentId}`, { state: { launched: name } }); return; }
      setError({ from, message: `${name} started, but the daemon didn't say which run it is. Look for it under Runs.` });
    } catch (err) {
      setError({ from, message: err.message });
    }
    setBusy(null);
  };

  const submit = (e) => {
    e.preventDefault();
    const text = task.trim();
    if (!text) setError({ from: 'task', message: 'Enter a task first.' });
    else launch('task', () => runTask(text));
  };

  const openFile = async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      let json;
      try { json = JSON.parse(await file.text()); } catch { throw new Error("This isn't a Cerberus run. Choose a file made with Save run."); }
      navigate(`/runs/${importRun(json)}`);
    } catch (err) {
      setError({ from: 'file', message: err.message });
    }
  };

  const picks = policies.filter((p) => TESTS[p.name]);
  const tests = (picks.length ? picks : policies).slice(0, 4);
  const say = (from) => error?.from === from && <p className="error" role="alert">{error.message}</p>;

  return (
    <>
      <RelayBanner />
      <div className="new">
        <h1 className="new__title">Start a run</h1>
        <p className="muted">Give an agent a task, then see each request it makes and what the kernel decides.</p>

        <form className="new__form" onSubmit={submit}>
          <label htmlFor="task" className="label">Task for the agent</label>
          <textarea id="task" className="input" rows={3} maxLength={MAX_TASK} value={task} onChange={(e) => setTask(e.target.value)} />
          <div className="new__go">
            <button className="button button--main button--tall" disabled={busy !== null}>{busy === 'task' ? 'Starting' : 'Run agent'}</button>
            <span className="muted">This starts a real agent in the sandbox.</span>
          </div>
          {say('task')}
        </form>

        <div className="new__columns">
          <section aria-labelledby="test-heading">
            <h2 className="section-title" id="test-heading">Test a policy</h2>
            {(status === 'idle' || status === 'loading') && <p className="muted">Loading policies</p>}
            {(status === 'sample' || status === 'error') && (
              <p className="muted">Can&apos;t reach the policy service, so there is nothing to test right now.</p>
            )}
            {status === 'ready' && (
              <>
                <ul className="tests">
                  {tests.map((p) => (
                    <li key={p.id}>
                      <div>
                        <p className="tests__name">{p.name}</p>
                        <p className="muted">{TESTS[p.name] || headline(p)}</p>
                        {say(p.id)}
                      </div>
                      <button type="button" className="button" aria-label={`Test ${p.name}`} disabled={busy !== null}
                        onClick={() => launch(p.id, () => runPolicy(p.id))}>
                        {busy === p.id ? 'Starting' : 'Test'}
                      </button>
                    </li>
                  ))}
                </ul>
                <Link to="/policies" className="link">
                  {policies.length > 1 ? `See all ${policies.length} policies` : 'See policies'}
                </Link>
              </>
            )}
          </section>

          <section aria-labelledby="watch-heading">
            <h2 className="section-title" id="watch-heading">{demoIsRecorded ? 'Watch a recorded run' : 'Watch an example'}</h2>
            <p className="muted">
              {!demoIsRecorded && 'A scripted example, not a real recording. '}
              An agent asks for two pages and the kernel blocks one. It works even when no agent can run.
            </p>
            <Link to={`/runs/${DEMO_ID}/replay`} className="button">{demoIsRecorded ? 'Play recording' : 'Play example'}</Link>

            <h2 className="section-title new__second">Open a saved run</h2>
            <p className="muted">Choose a file made with Save run.</p>
            <label className="button file">
              Choose file
              <input type="file" accept="application/json,.json" className="visually-hidden" onChange={openFile} />
            </label>
            {say('file')}
          </section>
        </div>
      </div>
    </>
  );
}
