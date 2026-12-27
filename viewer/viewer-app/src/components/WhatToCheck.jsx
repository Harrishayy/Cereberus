import { Link } from 'react-router';
import { DEMO_ID, RELAY_URL } from '../data/relay.js';

export default function WhatToCheck() {
  return (
    <section className="detail">
      <h2 className="section-title">What to check</h2>
      <div className="detail__columns">
        <div>
          <h3>The relay is running</h3>
          <p className="muted">Cerberus listens at <span className="mono">{RELAY_URL}</span>.</p>
        </div>
        <div>
          <h3>Your tunnel is open</h3>
          <p className="muted">If the sandbox is on another machine, that port must be forwarded to this one.</p>
        </div>
        <div>
          <h3>Need something to show now?</h3>
          <Link to={`/runs/${DEMO_ID}/replay`} className="button">Play example</Link>
        </div>
      </div>
    </section>
  );
}
