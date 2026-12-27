import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import logo from '../assets/cerberus-logo-white.svg';
import { useRelay } from '../data/relay.js';
import { elapsedOf, useClock } from '../hooks.js';
import { runStatus } from '../model/wording.js';

const DAEMON = {
  connected: 'Daemon connected', offline: 'Daemon offline', unknown: 'Daemon not verified',
};

export default function Sidebar() {
  const { runs, connected, tried, daemon } = useRelay();
  const { pathname } = useLocation();
  // Only used on small screens, where the list would push the run off screen.
  const [open, setOpen] = useState(false);
  const now = useClock(runs.some((r) => r.status === 'running'));
  const close = () => setOpen(false);

  return (
    <aside className="side">
      <Link to="/new" className="side__logo" aria-label="Cerberus, start page">
        <img src={logo} alt="" width="192" />
      </Link>
      <div className="side__body">
        <Link to="/new" className="button side__new" onClick={close}>New run</Link>

        <button type="button" className="button side__toggle" aria-expanded={open}
          aria-controls="run-list" onClick={() => setOpen(!open)}>
          {open ? 'Hide runs' : `Runs (${runs.length})`}
        </button>

        <nav aria-labelledby="runs-heading" id="run-list" className={`side__runs${open ? ' is-open' : ''}`}>
          <h2 id="runs-heading" className="side__heading">Runs</h2>
          {runs.length === 0 && <p className="side__none">None yet</p>}
          <ul>
            {runs.map((run) => {
              const url = `/runs/${encodeURIComponent(run.id)}`;
              const current = pathname === url || pathname === `${url}/replay`;
              return (
                <li key={run.id}>
                  <Link to={url} className="side__run" aria-current={current ? 'page' : undefined} onClick={close}>
                    <span className="side__name">{run.agent}</span>
                    <span className="side__status">{runStatus(run, elapsedOf(run, now))}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <nav aria-label="Settings" className="side__links">
          <NavLink to="/policies" className="side__link" onClick={close}>Policies</NavLink>
        </nav>

        <div className="side__state">
          <p className={tried && !connected ? 'is-warning' : undefined}>
            {connected ? 'Relay connected' : tried ? 'Relay offline' : 'Connecting to the relay'}
          </p>
          <p className={daemon === 'offline' ? 'is-warning' : undefined}>{DAEMON[daemon]}</p>
        </div>
      </div>
    </aside>
  );
}
