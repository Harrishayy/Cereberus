import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { runPolicy } from '../data/api.js';
import { usePolicies } from '../data/policies.js';
import { useTitle } from '../hooks.js';
import NotFound from './NotFound.jsx';

const MODES = {
  enforce: 'Enforcing. The kernel blocks anything not allowed below.',
  audit: 'Recording only. The kernel blocks nothing, and records what it would have blocked.',
};

export default function PolicyDetail() {
  const { id } = useParams();
  const { policies, status } = usePolicies();
  const policy = policies.find((p) => String(p.id) === id);
  if (!policy) return <NotFound title="Policy not found">It may have been deleted. Choose another from the list.</NotFound>;
  return <Detail key={id} policy={policy} editable={status === 'ready' && !policy.parse_error} />;
}

function Detail({ policy, editable }) {
  useTitle(policy.name);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const test = async () => {
    setBusy(true);
    setError('');
    try {
      const { agent_id: agentId, name } = await runPolicy(policy.id);
      if (agentId) { navigate(`/runs/${agentId}`, { state: { launched: name } }); return; }
      setError(`${name} started, but the daemon didn't say which run it is. Look for it under Runs.`);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  const hasBareHost = policy.allowed_hosts.some((h) => !/:\d+$/.test(h));
  return (
    <article>
      <header className="policy__head">
        <div>
          <h1 className="title">{policy.name}</h1>
          {!policy.parse_error && <p className="subtitle">{MODES[policy.mode] || MODES.enforce}</p>}
        </div>
        {editable && (
          <div className="actions">
            <Link to={`/policies/${policy.id}/edit`} className="button">Edit</Link>
            <button type="button" className="button button--main" disabled={busy} onClick={test}>{busy ? 'Starting' : 'Test policy'}</button>
          </div>
        )}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {policy.parse_error ? (
        <p className="error">Cerberus can&apos;t read this policy. Fix {policy.file} in a text editor, then reload this page.</p>
      ) : (
        <>
          <dl className="policy__rules">
            <Rule name="Allowed hosts" values={policy.allowed_hosts} none="None. All connections are blocked"
              hint={`The agent can connect only to these${hasBareHost ? '. Port 443 is assumed when none is given' : ''}`} />
            <Rule name="Allowed paths" values={policy.allowed_paths} none="None. All files are blocked" hint="Anything starting with these" />
            <Rule name="Allowed programs" values={policy.allowed_bins} none="Any program" hint="Anything starting with these" />
            <Rule name="Forbidden capabilities" values={policy.forbidden_caps} none="None" hint="Linux privileges the agent can never use" />
            <Rule name="Unencrypted traffic" values={[]} hint="Connections to ports without TLS"
              none={policy.deny_cleartext_egress ? 'Blocked, even to the hosts above' : 'Allowed to the hosts above'} />
          </dl>
          {editable && <p className="muted">Testing starts a real agent under this policy and opens the run so you can watch it.</p>}
        </>
      )}
    </article>
  );
}

function Rule({ name, hint, values, none }) {
  return (
    <div>
      <dt>{name}<span>{hint}</span></dt>
      <dd>{values.length ? <ul className="mono">{values.map((v) => <li key={v}>{v}</li>)}</ul> : <span className="muted">{none}</span>}</dd>
    </div>
  );
}
