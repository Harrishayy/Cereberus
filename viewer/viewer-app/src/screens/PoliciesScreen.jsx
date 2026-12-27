import { useState } from 'react';
import { Link, Navigate, Outlet, useMatch } from 'react-router';
import Banner from '../components/Banner.jsx';
import { loadPolicies, usePolicies } from '../data/policies.js';
import { headline } from '../model/policyCheck.js';

const matches = (p, query) => [p.name, ...p.allowed_hosts, ...p.allowed_paths]
  .some((v) => v.toLowerCase().includes(query));

export default function PoliciesScreen() {
  const { status, policies, error } = usePolicies();
  const [query, setQuery] = useState('');
  const atRoot = useMatch('/policies');
  const isNew = useMatch('/policies/new');
  const loading = status === 'idle' || status === 'loading';

  if (atRoot && policies.length > 0) return <Navigate to={`/policies/${policies[0].id}`} replace />;

  const shown = policies.filter((p) => matches(p, query.trim().toLowerCase()));
  return (
    <>
      {status === 'sample' && (
        <Banner action={<button type="button" className="button" onClick={loadPolicies}>Try now</button>}>
          <strong>Can&apos;t reach the policy service.</strong> These are sample policies and can&apos;t be saved.
        </Banner>
      )}
      {status === 'error' && (
        <Banner action={<button type="button" className="button" onClick={loadPolicies}>Try now</button>}>
          <strong>Couldn&apos;t load the policies.</strong> {error}
        </Banner>
      )}
      <div className="policies">
        <section className="policies__side" aria-labelledby="policies-heading">
          <div className="policies__top">
            <h2 className="title" id="policies-heading">Policies</h2>
            {status === 'ready' && <Link to="/policies/new" className="button">New policy</Link>}
          </div>
          <div className="policies__find">
            <label htmlFor="find">Find by name, host or path</label>
            <input id="find" type="search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {loading && <p className="policies__none muted">Loading policies</p>}
          {status === 'ready' && policies.length === 0 && <p className="policies__none muted">None yet</p>}
          {policies.length > 0 && shown.length === 0 && (
            <div className="policies__none">
              <p>No policies match &apos;{query}&apos;</p>
              <button type="button" className="button" onClick={() => setQuery('')}>Clear search</button>
            </div>
          )}
          <nav aria-label="Policies">
            <ul className="policies__list">
              {shown.map((p) => <PolicyLink key={p.id} policy={p} />)}
            </ul>
          </nav>
        </section>
        <div className="policies__main">
          {!loading && !(atRoot && !isNew) && <Outlet />}
        </div>
      </div>
    </>
  );
}

function PolicyLink({ policy }) {
  const current = useMatch(`/policies/${policy.id}/*`);
  return (
    <li>
      <Link to={`/policies/${policy.id}`} aria-current={current ? 'page' : undefined}>
        <strong>{policy.name}</strong><span>{headline(policy)}</span>
      </Link>
    </li>
  );
}
