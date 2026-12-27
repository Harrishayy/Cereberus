import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useTitle(title) {
  useEffect(() => { document.title = title ? `${title} · Cerberus` : 'Cerberus'; }, [title]);
}

// A clock that ticks only while `active`. Slower with reduced motion.
export function useClock(active) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return undefined;
    const slow = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const id = setInterval(() => setNow(performance.now()), slow ? 1000 : 100);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

// Seconds since a live run began. Counts from when its last event reached this
// browser, so a VM whose clock is wrong can't push the trace off screen.
export function elapsedOf(run, now) {
  const known = run.lastTs - run.startTs;
  return run.status === 'running' && run.receivedAt ? known + Math.max(0, now - run.receivedAt) / 1000 : known;
}

export function useWidth(initial = 800) {
  const ref = useRef(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
