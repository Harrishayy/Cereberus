import { Link } from 'react-router';
import { logLines } from '../model/trace.js';
import { urlsIn } from '../model/link.js';
import * as say from '../model/wording.js';
import LogBox from './LogBox.jsx';

const RULES_SHOWN = 12;

export default function DetailPanel({ run, row, aiAvailable, following }) {
  if (!row) return null;
  if (row.kind === 'check') return <CheckDetail run={run} row={row} aiAvailable={aiAvailable} following={following} />;
  if (row.kind === 'call') return <CallDetail run={run} row={row} />;
  return <StepDetail run={run} row={row} />;
}

// Label and value pairs. Anything the event didn't include is left out.
function Facts({ items }) {
  return (
    <dl className="facts">
      {items.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value, plain]) => (
        <div key={label}><dt>{label}</dt><dd className={plain ? undefined : 'mono'}>{value}</dd></div>
      ))}
    </dl>
  );
}

function CheckDetail({ run, row, aiAvailable, following }) {
  const { event: e, call, outcome } = row;
  const pending = outcome === 'pending';
  const url = call && urlsIn(call.args).find((u) => e.port === undefined || u.port === e.port);
  const title = pending
    ? `${run.status === 'running' ? 'Waiting for a decision on' : 'No decision recorded for'} ${say.hostOf(e, call)}`
    : say.kernelHeadline(e, outcome, call, run.policy);
  return (
    <section className="detail" aria-label="Details">
      <h2 className={`section-title${outcome === 'blocked' ? ' is-blocked' : ''}`}>{title}</h2>
      <div className="detail__columns">
        <Facts items={[
          ['Requested by', call?.tool],
          ['Type', call ? '' : say.pillarName(e), true],
          ['URL', url?.href],
          ['Address', e.pillar === 'net' ? e.target : ''],
          ['Path', e.pillar === 'file' || e.pillar === 'exec' ? e.path : ''],
          ['Operation', e.pillar === 'cred' ? e.target : ''],
          ['Capabilities', e.pillar === 'cred' ? say.targetOf(e, run.policy) !== e.target && say.targetOf(e, run.policy) : ''],
          ['Process', [e.comm, e.pid !== undefined && `pid ${e.pid}`].filter(Boolean).join(', ')],
          ['Reason', pending ? '' : e.reason],
          ['Rule matched', e.matchedRule],
          ['Time', say.eventTime(run, e.ts)],
        ].map(([l, v, p]) => [l, v || '', p])} />
        <PolicyRules run={run} event={e} />
        {pending && following ? <Following /> : <Summary run={run} aiAvailable={aiAvailable} />}
      </div>
    </section>
  );
}

const RULES = {
  net: { key: 'hosts', allow: 'allows only these hosts', none: 'allows no hosts', what: 'connect to that host', add: 'Add the host to its policy' },
  file: { key: 'paths', allow: 'allows only paths starting with', none: 'allows no files', what: 'read that file', add: 'Add the path to its policy' },
  exec: { key: 'programs', allow: 'allows only programs starting with', none: 'allows any program', what: 'run that program', add: 'Add the program to its policy' },
  cred: { key: 'capabilities', allow: 'forbids these capabilities', none: 'forbids no capabilities', what: 'use that privilege', add: 'Remove it from the forbidden capabilities in its policy' },
};

function PolicyRules({ run, event }) {
  const rule = RULES[event.pillar];
  const list = run.policy?.[rule.key];
  const name = run.policy?.name || 'The policy';
  if (!list) {
    return (
      <div>
        <h3 className="detail__label">If this agent should {rule.what}</h3>
        <p>{rule.add}, then test the policy again.</p>
        <Link to="/policies" className="button">Open policies</Link>
      </div>
    );
  }
  return (
    <div>
      <h3 className="detail__label">{name} {list.length ? rule.allow : rule.none}</h3>
      {list.length > 0 && (
        <ul className="rules mono">
          {list.slice(0, RULES_SHOWN).map((v) => <li key={v}>{v}</li>)}
        </ul>
      )}
      {list.length > RULES_SHOWN && <p className="muted">and {list.length - RULES_SHOWN} more</p>}
      {event.pillar === 'net' && run.policy.denyCleartext && <p>It also refuses ports without encryption.</p>}
      {run.policy.id !== undefined && <Link to={`/policies/${run.policy.id}`} className="button">Open policy</Link>}
    </div>
  );
}

function Following() {
  return (
    <div>
      <h3 className="detail__label">Following the latest step</h3>
      <p>New steps appear at the bottom. Select any step to stop following and read it.</p>
    </div>
  );
}

function Summary({ run, aiAvailable }) {
  if (run.summary) {
    return <div><h3 className="detail__label">AI summary, may be wrong</h3><p>{run.summary}</p></div>;
  }
  // Examples and imported runs never get a summary, so don't promise one.
  if (run.source !== 'live') return null;
  return (
    <div>
      <h3 className="detail__label">AI summary</h3>
      <p>{aiAvailable === false ? 'Not available. The server has no OpenAI key.' : 'None yet.'}</p>
    </div>
  );
}

function CallDetail({ run, row }) {
  const { event: e, result } = row;
  const args = Object.entries(e.args).map(([k, v]) => [
    k === 'url' ? 'URL' : k, typeof v === 'string' ? v : JSON.stringify(v),
  ]);
  const reply = !result ? '' : result.status !== undefined ? String(result.status)
    : result.ok === true ? 'Succeeded' : result.ok === false ? 'Failed' : 'Received';
  return (
    <section className="detail" aria-label="Details">
      <h2 className="section-title">{e.tool} {row.target}</h2>
      <Facts items={[
        ...args,
        ['Looked up as', e.resolvedIps.join(', ')],
        ['Reply', reply],
        ['Size', result?.chars === undefined ? '' : `${result.chars.toLocaleString('en-GB')} characters`, true],
        ['Error', result?.error],
        ['Kernel', row.checks.length ? '' : 'No check was matched to this step', true],
        ['Time', say.eventTime(run, e.ts)],
      ]} />
    </section>
  );
}

function StepDetail({ run, row }) {
  if (row.tone === 'crash') {
    const lines = logLines(run).map((e) => e.line);
    const reason = run.crashReason && !lines.some((l) => l.includes(run.crashReason)) ? run.crashReason : '';
    return (
      <div className="detail">
        {reason && <p className="detail__reason">The agent reported: <span className="mono">{reason}</span></p>}
        <LogBox title="Last lines from the agent" lines={lines} />
      </div>
    );
  }
  if (row.lines) return <div className="detail"><LogBox title="Output from the agent" lines={row.lines} limit={200} /></div>;
  const title = { task: 'Task', answer: "Agent's answer" }[row.event.type] || row.name;
  return (
    <section className="detail" aria-label="Details">
      <h2 className="section-title">{title}</h2>
      {row.event.text && <p className="detail__text">{row.event.text}</p>}
      <Facts items={[
        ['Exit code', row.event.type === 'end' ? run.exitCode : ''],
        ['Time', say.eventTime(run, row.event.ts)],
      ]} />
    </section>
  );
}
