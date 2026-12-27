import { useEffect, useRef, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router';
import { createPolicy, nextPolicyId, updatePolicy } from '../data/api.js';
import { loadPolicies, usePolicies } from '../data/policies.js';
import { useTitle } from '../hooks.js';
import { checkField, checkName, FIELDS, toLines } from '../model/policyCheck.js';
import { plural } from '../model/wording.js';
import NotFound from './NotFound.jsx';

const BLANK = {
  name: '', mode: 'enforce', deny_cleartext_egress: false,
  allowed_hosts: [], allowed_paths: [], allowed_bins: [], forbidden_caps: [],
};
const LISTS = [
  ['allowed_hosts', 'Allowed hosts', 'One per line: host:port, IP address or CIDR range. Port 443 is assumed when none is given', 'None listed means all connections are blocked'],
  ['allowed_paths', 'Allowed paths', 'One per line. Allows anything starting with these', 'None listed means all files are blocked'],
  ['allowed_bins', 'Allowed programs', 'One full path per line. Allows anything starting with these', 'None listed means any program can run'],
  ['forbidden_caps', 'Forbidden capabilities', 'One per line, such as CAP_SYS_ADMIN', ''],
];

export default function PolicyForm() {
  const { id } = useParams();
  const { policies, status } = usePolicies();
  if (status !== 'ready') {
    return <NotFound title="Policies can't be edited right now">The policy service can&apos;t be reached.</NotFound>;
  }
  if (id === undefined) return <Form key="new" policy={BLANK} taken={policies.map((p) => p.name)} />;
  const policy = policies.find((p) => String(p.id) === id);
  if (!policy || policy.parse_error) return <NotFound title="Policy not found">Choose another from the list.</NotFound>;
  return <Form key={id} policy={policy} taken={[]} />;
}

function Form({ policy, taken }) {
  const isNew = policy.id === undefined;
  const heading = isNew ? 'New policy' : `Edit ${policy.name}`;
  const navigate = useNavigate();
  // The list reloads after a save; keep comparing with what was opened.
  const [original] = useState(() => ({
    name: policy.name, mode: policy.mode, clear: !!policy.deny_cleartext_egress,
    ...Object.fromEntries(LISTS.map(([key]) => [key, toLines(policy[key])])),
  }));
  const [values, setValues] = useState(original);
  const [visited, setVisited] = useState({}); // fields whose problems may be shown
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const leaving = useRef(false);
  const form = useRef(null);
  const dialog = useRef(null);
  useTitle(heading);

  const dirty = Object.keys(original).some((key) => values[key] !== original[key]);
  const checked = Object.fromEntries(LISTS.map(([key]) => [key, checkField(key, values[key])]));
  const nameProblem = isNew ? checkName(values.name, taken) : null;

  const blocker = useBlocker(({ currentLocation, nextLocation }) => (
    dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname
  ));
  useEffect(() => {
    if (blocker.state === 'blocked') dialog.current.showModal();
  }, [blocker.state]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (key, value) => setValues((old) => ({ ...old, [key]: value }));
  const visit = (key) => setVisited((old) => ({ ...old, [key]: true }));
  const leave = (to) => { leaving.current = true; navigate(to); };

  const save = async (e) => {
    e.preventDefault();
    setVisited(Object.fromEntries(['name', ...LISTS.map(([key]) => key)].map((key) => [key, true])));
    const bad = nameProblem ? 'name' : LISTS.map(([key]) => key).find((key) => checked[key].errors.length);
    if (bad) { form.current.elements[bad].focus(); return; }
    setSaving(true);
    setFailure('');
    const body = {
      name: values.name, mode: values.mode, deny_cleartext_egress: values.clear,
      ...Object.fromEntries(LISTS.map(([key]) => [key, checked[key].values])),
    };
    try {
      const saved = isNew
        ? await createPolicy({ ...body, id: await nextPolicyId() })
        : await updatePolicy(policy.id, body);
      await loadPolicies();
      leave(`/policies/${saved.id}`);
    } catch (err) {
      setFailure(err.message);
      setSaving(false);
    }
  };

  const problems = [
    visited.name && nameProblem && 'the name',
    ...LISTS.filter(([key]) => visited[key] && checked[key].errors.length)
      .map(([key]) => plural(checked[key].errors.length, FIELDS[key].noun, FIELDS[key].nouns)),
  ].filter(Boolean);
  const listed = problems.length > 1 ? `${problems.slice(0, -1).join(', ')} and ${problems.at(-1)}` : problems[0];

  return (
    <>
      <form ref={form} className="edit" onSubmit={save} noValidate>
        <div className="edit__body">
          <h1 className="title">{heading}</h1>

          {isNew && (
            <div className="field">
              <label htmlFor="name" className="label">Name</label>
              <p className="muted" id="name-hint">Lowercase letters, numbers and hyphens</p>
              <input id="name" name="name" className="input mono" value={values.name} autoComplete="off" spellCheck={false}
                aria-describedby="name-hint name-error" aria-invalid={!!(visited.name && nameProblem)}
                onChange={(e) => set('name', e.target.value)} onBlur={() => visit('name')} />
              <p className="field__error" id="name-error">{visited.name && nameProblem}</p>
            </div>
          )}

          <fieldset className="field">
            <legend className="label">When something isn&apos;t allowed</legend>
            <div className="choices">
              {[['enforce', 'Enforce', 'The kernel blocks it'], ['audit', 'Audit', 'It goes ahead and is recorded']].map(([mode, label, hint]) => (
                <label key={mode} className="choice">
                  <input type="radio" name="mode" value={mode} checked={values.mode === mode} onChange={() => set('mode', mode)} />
                  <span><strong>{label}</strong><span className="muted">{hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>

          {LISTS.map(([key, label, hint, empty]) => {
            const errors = visited[key] ? checked[key].errors : [];
            const lines = values[key].split('\n').length;
            return (
              <div className="field" key={key}>
                <label htmlFor={key} className="label">{label}</label>
                <p className="muted" id={`${key}-hint`}>{hint}</p>
                <textarea id={key} name={key} className="input mono" value={values[key]} spellCheck={false}
                  rows={Math.min(12, Math.max(2, lines))} aria-describedby={`${key}-hint ${key}-error`} aria-invalid={errors.length > 0}
                  onChange={(e) => set(key, e.target.value)} onBlur={() => visit(key)} />
                <div className="field__error" id={`${key}-error`}>
                  {errors.map((err) => <p key={err.message}>{err.message}</p>)}
                </div>
                {empty && values[key].trim() === '' && <p className="muted">{empty}</p>}
              </div>
            );
          })}

          <label className="check">
            <input type="checkbox" checked={values.clear} onChange={(e) => set('clear', e.target.checked)} />
            <span><strong>Block unencrypted traffic</strong><span className="muted">Refuses connections to ports without TLS, even for allowed hosts</span></span>
          </label>
        </div>

        <footer className="edit__foot">
          <button className="button button--main" disabled={saving}>{saving ? 'Saving' : isNew ? 'Create policy' : 'Save changes'}</button>
          <button type="button" className="button" onClick={() => leave(isNew ? '/policies' : `/policies/${policy.id}`)}>
            {isNew ? 'Cancel' : 'Discard'}
          </button>
          <p className="error" role="status">{failure || (listed && `Fix ${listed} before saving`)}</p>
        </footer>
      </form>

      <dialog ref={dialog} className="ask" aria-labelledby="ask-title" onClose={() => blocker.state === 'blocked' && blocker.reset()}>
        <h2 className="section-title" id="ask-title">{isNew ? 'Discard this policy?' : `Discard changes to ${policy.name}?`}</h2>
        <p>What you typed hasn&apos;t been saved.</p>
        <div className="actions">
          <button type="button" className="button" onClick={() => dialog.current.close()}>Keep editing</button>
          <button type="button" className="button" onClick={() => blocker.proceed()}>Discard changes</button>
        </div>
      </dialog>
    </>
  );
}
