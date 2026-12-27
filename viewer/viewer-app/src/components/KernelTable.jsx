import { eventTime, pillarName, tableName, targetOf } from '../model/wording.js';

// Used when a run has kernel checks but no agent steps to hang them on.
export default function KernelTable({ rows, run, selectedId, onSelect }) {
  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.closest('table').querySelectorAll('tbody button')];
    const next = all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  };
  return (
    <>
      <p className="table-note">
        This agent sent no activity of its own, so Cerberus can&apos;t show which step caused each check.
      </p>
      <div className="table-scroll" role="region" aria-label="Kernel checks" tabIndex={0}>
        <table className="checks">
          <thead>
            <tr><th>Kernel check</th><th>Target</th><th>Reason</th><th>Process</th><th>Time</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (row.kind === 'fold' ? (
              <tr key={row.id} className="checks__fold" onClick={() => onSelect(row)}>
                <td colSpan={5}>
                  <button type="button" aria-expanded={row.open} onKeyDown={onKey}
                    onClick={(e) => { e.stopPropagation(); onSelect(row); }}>
                    {row.name}<span className="row__toggle">{row.open ? 'Hide' : 'Show'}</span>
                  </button>
                </td>
              </tr>
            ) : (
              <tr key={row.id} onClick={() => onSelect(row)}
                className={[row.outcome === 'blocked' && 'is-blocked', row.id === selectedId && 'is-selected'].filter(Boolean).join(' ')}>
                <td>
                  <button type="button" aria-pressed={row.id === selectedId} onKeyDown={onKey}
                    onClick={(e) => { e.stopPropagation(); onSelect(row); }}>
                    {row.outcome === 'pending' ? `${pillarName(row.event)} checking` : tableName(row.event, row.outcome)}
                  </button>
                </td>
                <td className="mono">{targetOf(row.event, run.policy)}</td>
                <td>{row.note.replace('. No matching step', '')}</td>
                <td className="mono">{row.event.comm}</td>
                <td className="mono">{eventTime(run, row.event.ts)}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </>
  );
}
