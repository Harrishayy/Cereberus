import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import RelayBanner from '../components/RelayBanner.jsx';
import RunView from '../components/RunView.jsx';
import WhatToCheck from '../components/WhatToCheck.jsx';
import { runPolicy, runTask } from '../data/api.js';
import { DEMO_ID, demoRun, downloadRun, useRelay } from '../data/relay.js';
import { elapsedOf, useClock, useTitle } from '../hooks.js';
import { hasAgentSteps } from '../model/trace.js';
import { onlyChecks, runSubtitle, runTitle } from '../model/wording.js';
import NotFound from './NotFound.jsx';

export default function RunScreen() {
  const { id } = useParams();
  const { state } = useLocation();
  const { runs, restored } = useRelay();
  const run = id === DEMO_ID ? demoRun() : runs.find((r) => r.id === id);

  if (run) return <Run key={id} run={run} />;
  if (!restored) return <div className="message"><p className="muted">Loading runs</p></div>;
  if (state?.launched) return <Starting name={state.launched} />;
  return (
    <NotFound title="This run isn't in this browser">
      Cerberus keeps the latest 50 runs in the browser that saw them. To open a run from somewhere else, use its saved file.
    </NotFound>
  );
}

function Starting({ name }) {
  useTitle(`Starting ${name}`);
  return (
    <>
      <RelayBanner />
      <div className="message">
        <h1 className="title">Starting {name}</h1>
        <p className="muted">Waiting for its first event.</p>
      </div>
    </>
  );
}

function Run({ run: latest }) {
  const { connected, tried, aiAvailable } = useRelay();
  const [selectedId, setSelectedId] = useState(null);
  const [paused, setPaused] = useState(null); // { run, elapsed }
  const live = latest.status === 'running' && !onlyChecks(latest);
  const now = useClock(live && !paused);

  const run = paused?.run ?? latest;
  const elapsed = paused?.elapsed ?? elapsedOf(latest, now);
  const running = live || !!paused;
  const following = running && selectedId === null;
  const unseen = paused ? latest.events.length + latest.dropped - paused.run.events.length - paused.run.dropped : 0;
  const lost = tried && !connected && run.status === 'incomplete';
  const select = useCallback((rowId) => setSelectedId(rowId), []);

  const title = runTitle(run);
  useTitle(title);

  const line = run.status === 'running' && !onlyChecks(run) ? { t: elapsed, tone: 'now' }
    : run.status === 'incomplete' ? { t: run.lastTs - run.startTs, tone: 'lost' } : null;

  return (
    <>
      <RelayBanner />
      <header className="head">
        <div>
          <h1 className="title">{title}</h1>
          <p className="subtitle">
            {run.source === 'scripted' && 'Scripted example. '}
            {runSubtitle(run, elapsed)}
          </p>
        </div>
        <div className="actions">
          {running && selectedId !== null && (
            <button type="button" className="button" onClick={() => setSelectedId(null)}>Follow latest</button>
          )}
          {running && (paused
            ? <button type="button" className="button" onClick={() => setPaused(null)}>{unseen ? `Resume, ${unseen} new` : 'Resume'}</button>
            : <button type="button" className="button" onClick={() => setPaused({ run: latest, elapsed })}>Pause view</button>)}
          {!running && <FinishedActions run={run} />}
        </div>
      </header>
      <RunView run={run} now={elapsed} selectedId={selectedId} onSelect={select} following={following}
        line={line} aiAvailable={aiAvailable} replaceDetail={lost ? <WhatToCheck /> : null} />
    </>
  );
}

// What it takes to start the same thing again, or null if we can't.
function relaunch(run) {
  if (run.agent === 'llm-agent' && run.task) return () => runTask(run.task);
  if (run.launchMode === 'daemon' && run.policy?.id !== undefined) return () => runPolicy(run.policy.id);
  return null;
}

function FinishedActions({ run }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const again = run.status === 'crashed' ? relaunch(run) : null;

  const runAgain = async () => {
    setBusy(true);
    setError('');
    try {
      const { agent_id: agentId, name } = await again();
      if (agentId) navigate(`/runs/${agentId}`, { state: { launched: name } });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  return (
    <>
      <button type="button" className="button" onClick={() => downloadRun(run)}>Save run</button>
      {hasAgentSteps(run) && <Link to={`/runs/${encodeURIComponent(run.id)}/replay`} className="button">Replay</Link>}
      {again && <button type="button" className="button button--main" disabled={busy} onClick={runAgain}>{busy ? 'Starting' : 'Run again'}</button>}
      {error && <p className="error actions__error" role="alert">{error}</p>}
    </>
  );
}
