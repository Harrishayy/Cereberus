import { useState } from 'react';

export default function LogBox({ title, lines, limit = 20 }) {
  const [copied, setCopied] = useState('');
  const text = lines.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied');
    } catch {
      setCopied('Your browser blocked copying. Select the text instead.');
    }
  };
  return (
    <section className="log">
      {title && <h2 className="section-title">{title}</h2>}
      {lines.length === 0 ? <p className="muted">The agent printed nothing.</p> : (
        <>
          {lines.length > limit && <p className="muted">Showing the last {limit} of {lines.length} lines.</p>}
          <pre className="log__box" tabIndex={0}>{lines.slice(-limit).join('\n')}</pre>
          <div className="log__actions">
            <button type="button" className="button" onClick={copy}>Copy log</button>
            <span role="status" className="muted">{copied}</span>
          </div>
        </>
      )}
    </section>
  );
}
