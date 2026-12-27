import { useCallback, useEffect, useMemo, useState } from 'react';
import DetailPanel from './DetailPanel.jsx';
import KernelTable from './KernelTable.jsx';
import Trace from './Trace.jsx';
import { buildTrace, defaultRow } from '../model/trace.js';
import { onlyChecks } from '../model/wording.js';

// The trace (or table) and the details under it. Live, finished and replayed
// runs all use this, so they can't disagree.
export default function RunView({
  run, now, span, selectedId, onSelect, aiAvailable, following = false, line, footer, replaceDetail,
}) {
  const [open, setOpen] = useState(() => new Set());
  const trace = useMemo(() => buildTrace(run, { now, open }), [run, now, open]);

  const select = useCallback((row) => {
    if (row.kind !== 'fold') { onSelect(row.id); return; }
    setOpen((old) => {
      const next = new Set(old);
      if (!next.delete(row.id)) next.add(row.id);
      return next;
    });
  }, [onSelect]);

  const useTable = !trace.hasSteps && (run.status !== 'running' || onlyChecks(run))
    && run.events.some((e) => e.type === 'kernel');
  const rows = useTable ? trace.rows.filter((r) => r.kind !== 'step') : trace.rows;

  const newest = rows.findLast((r) => r.kind !== 'fold')?.id ?? null;
  const automatic = following ? newest : defaultRow(rows);
  const selected = rows.find((r) => r.id === selectedId) || (replaceDetail ? null : rows.find((r) => r.id === automatic));

  useEffect(() => {
    if (following && newest !== null) {
      document.querySelector(`[data-row="${newest}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [following, newest]);

  return (
    <>
      {useTable
        ? <KernelTable rows={rows} run={run} selectedId={selected?.id} onSelect={select} />
        : <Trace rows={rows} span={span ?? trace.span} line={line} footer={footer} selectedId={selected?.id} onSelect={select} />}
      <div className="panel">
        {!selected && replaceDetail
          ? replaceDetail
          : <DetailPanel run={run} row={selected} aiAvailable={aiAvailable} following={following} />}
      </div>
    </>
  );
}
