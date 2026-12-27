import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import RunView from '../components/RunView.jsx';
import { DEMO_ID, demoRun, useRelay } from '../data/relay.js';
import { useTitle } from '../hooks.js';
import { cutRun, nextStep, previousStep, runLength, stepTimes } from '../model/replay.js';
import { buildTrace } from '../model/trace.js';
import { clock, plural, replaySubtitle, replayTitle } from '../model/wording.js';
import NotFound from './NotFound.jsx';

export default function ReplayScreen() {
  const { id } = useParams();
  const { runs, restored } = useRelay();
  const run = id === DEMO_ID ? demoRun() : runs.find((r) => r.id === id);
  if (run) return <Replay key={id} source={run} />;
  if (!restored) return <div className="message"><p className="muted">Loading runs</p></div>;
  return <NotFound title="This run isn't in this browser">To replay a run from somewhere else, open its saved file from New run.</NotFound>;
}

function madeOn(run) {
  if (run.source === 'scripted') return 'Scripted example.';
  const date = new Date(run.recordedAt || run.startTs * 1000);
  return `Recorded ${date.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(' at ', ', ')}.`;
}

function Replay({ source }) {
  // Replay the run as it is now, even if a live one is still growing.
  const [run] = useState(source);
  const { aiAvailable } = useRelay();
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [selectedId, setSelectedId] = useState(null);

  const length = runLength(run);
  const done = t >= length;
  const { times, span } = useMemo(() => {
    const full = buildTrace(run);
    return { times: stepTimes(full.rows), span: full.span };
  }, [run]);
  const seen = run.events.filter((e) => e.ts <= run.startTs + t + 1e-6).length;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` matters only when it reveals another event
  const cut = useMemo(() => cutRun(run, t), [run, seen, done]);
  const left = times.filter((s) => s > t + 1e-6).length;

  useEffect(() => {
    if (!playing || done) return undefined;
    const slow = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const passed = (now - last) / 1000;
      last = now;
      setT((old) => Math.min(length, old + passed));
    }, slow ? 1000 : 50);
    return () => clearInterval(id);
  }, [playing, done, length]);

  const jump = (to) => { setPlaying(false); setSelectedId(null); setT(to); };
  const toggle = () => {
    if (done) { setT(0); setSelectedId(null); setPlaying(true); } else setPlaying(!playing);
  };
  const select = useCallback((rowId) => setSelectedId(rowId), []);
  useTitle(`Replay of ${run.agent}`);

  return (
    <>
      <div className="replay" role="group" aria-label="Replay controls">
        <p className="replay__text"><strong>Replay</strong><span>{madeOn(run)} Nothing is running now.</span></p>
        <div className="replay__controls">
          <button type="button" className="button button--clear" disabled={t <= 0} onClick={() => jump(previousStep(times, t))}>Previous</button>
          <button type="button" className="button button--clear" onClick={toggle}>{done ? 'Play again' : playing ? 'Pause' : 'Play'}</button>
          <button type="button" className="button button--clear" disabled={done} onClick={() => jump(nextStep(times, t) ?? length)}>Next</button>
          <span className="replay__clock">{clock(t)} of {clock(length)}</span>
          <Link to={run.id === DEMO_ID ? '/new' : `/runs/${encodeURIComponent(run.id)}`} className="button button--clear">Exit replay</Link>
        </div>
      </div>
      <header className="head">
        <div>
          <h1 className="title">{replayTitle(cut, done)}</h1>
          <p className="subtitle">{replaySubtitle(run)}</p>
        </div>
      </header>
      <RunView run={cut} now={t} span={span} selectedId={selectedId} onSelect={select} following={!done && selectedId === null}
        line={done ? null : { t, tone: 'now' }} aiAvailable={aiAvailable}
        footer={left > 0 ? `${plural(left, 'more step')} to play` : null} />
    </>
  );
}
