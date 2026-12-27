import { memo, useRef } from 'react';
import { useWidth } from '../hooks.js';
import { rowLabel, tickLabel, ticks } from '../model/trace.js';

const NOTE_GAP = 18;
const NOTE_EDGE = 12;
const NOTE_MAX = 440;
const CHAR_WIDTH = 6.6; // average at 14px; only decides which side a note goes

// Put the note after the mark, or before it when it would run off the edge.
function placeNote(text, from, to, span, width) {
  const right = width - (to / span) * width - NOTE_GAP - NOTE_EDGE;
  const left = (from / span) * width - NOTE_GAP - NOTE_EDGE;
  const need = Math.min(NOTE_MAX, text.length * CHAR_WIDTH);
  if (need <= right || right >= left) {
    return { left: `calc(${(to / span) * 100}% + ${NOTE_GAP}px)`, maxWidth: Math.max(0, Math.min(NOTE_MAX, right)) };
  }
  return { right: `calc(${100 - (from / span) * 100}% + ${NOTE_GAP}px)`, maxWidth: Math.min(NOTE_MAX, left) };
}

function Bar({ from, to, span, tone }) {
  return <span className={`bar bar--${tone}`} style={{ left: `${(from / span) * 100}%`, width: `${((to - from) / span) * 100}%` }} />;
}
function Mark({ t, span, tone }) {
  return <span className={`mark mark--${tone}`} style={{ left: `${(t / span) * 100}%` }} />;
}

function Marks({ row, span }) {
  if (row.kind === 'step') return <Mark t={row.t} span={span} tone={row.tone} />;
  if (row.kind === 'fold') return <Bar from={row.from} to={row.t} span={span} tone="fold" />;
  if (row.kind === 'call') {
    const gate = row.gate ?? row.end;
    return (
      <>
        <Bar from={row.t} to={gate} span={span} tone="agent" />
        {!row.blocked && row.end > gate && <Bar from={gate} to={row.end} span={span} tone="wait" />}
      </>
    );
  }
  // A kernel check. The gate reaches up to the call that caused it.
  const depth = row.linked ? row.call_depth : 0;
  return (
    <>
      {row.from === null
        ? <Mark t={row.t} span={span} tone={row.outcome} />
        : <Bar from={row.from} to={row.t} span={span} tone={row.outcome} />}
      {row.outcome !== 'pending' && row.outcome !== 'recorded' && (
        <span className={`gate gate--${row.outcome}`}
          style={{ left: `${(row.t / span) * 100}%`, '--depth': depth }} />
      )}
    </>
  );
}

// A live trace is redrawn ten times a second. Skip rows that look the same:
// an opened group can hold thousands.
const LOOKS = ['id', 'name', 'target', 'note', 't', 'from', 'gate', 'end', 'outcome', 'blocked', 'linked', 'open', 'call_depth', 'call_end'];
const sameLook = (a, b) => a.span === b.span && a.width === b.width && a.selected === b.selected
  && a.onSelect === b.onSelect && LOOKS.every((k) => a.row[k] === b.row[k]);

const Row = memo(function Row({ row, span, width, selected, onSelect, onKey }) {
  const isFold = row.kind === 'fold';
  const end = row.kind === 'call' ? row.end : Math.max(row.t, row.call_end ?? 0);
  const from = row.kind === 'check' ? (row.from ?? row.t) : row.t;
  const blocked = row.outcome === 'blocked';
  return (
    <button type="button" data-row={row.id}
      className={`row row--${row.kind}${blocked ? ' row--blocked' : ''}`}
      aria-label={rowLabel(row)}
      aria-pressed={isFold ? undefined : selected}
      aria-expanded={isFold ? row.open : undefined}
      onClick={() => onSelect(row)} onKeyDown={onKey}>
      <span className="row__name" aria-hidden="true">
        <span className="row__verb">{row.name}</span>
        {row.target && <> <span className="mono">{row.target}</span></>}
        {isFold && <span className="row__toggle">{row.open ? 'Hide' : 'Show'}</span>}
      </span>
      <span className="row__time" aria-hidden="true">
        <Marks row={row} span={span} />
        {row.note && <span className="row__note" style={placeNote(row.note, from, end, span, width)}>{row.note}</span>}
      </span>
    </button>
  );
}, sameLook);

// How far up each check's gate has to reach, and where its call's bar ends.
function placeGates(rows) {
  let depth = 0;
  let callEnd = 0;
  return rows.map((row) => {
    if (row.kind === 'call') { depth = 0; callEnd = row.end; return row; }
    if (row.kind !== 'check' || !row.linked) return row;
    depth += 1;
    return { ...row, call_depth: depth, call_end: callEnd };
  });
}

// `line` is { t, tone: 'now' | 'lost' } — where the clock is, or stopped.
export default function Trace({ rows, span, line, selectedId, onSelect, footer }) {
  const [axisRef, width] = useWidth();
  const box = useRef(null);
  const marks = ticks(span);
  const step = marks[1] ?? span;

  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...box.current.querySelectorAll('[data-row]')];
    const next = all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  };

  const placed = placeGates(rows);

  return (
    <div className="trace-scroll" tabIndex={-1}>
      <div className="trace" style={{ '--grid-step': `${(step / span) * 100}%` }}>
        <div className="trace__axis" aria-hidden="true">
          <span className="trace__head">Step</span>
          <span className="trace__ticks" ref={axisRef}>
            {marks.map((t) => <span key={t} style={{ left: `${(t / span) * 100}%` }}>{tickLabel(t)}</span>)}
          </span>
        </div>
        <div className="trace__rows" role="group" aria-label="Steps, in time order" ref={box}>
          {placed.map((row) => (
            <Row key={row.id} row={row} span={span} width={width} selected={row.id === selectedId}
              onSelect={onSelect} onKey={onKey} />
          ))}
          {rows.length === 0 && <p className="trace__empty">Waiting for the first step</p>}
        </div>
        {line && line.t <= span && (
          <div className="trace__line-area" aria-hidden="true">
            <span className={`trace__line trace__line--${line.tone}`} style={{ left: `${(line.t / span) * 100}%` }} />
          </div>
        )}
      </div>
      {footer && <p className="trace__footer">{footer}</p>}
    </div>
  );
}
