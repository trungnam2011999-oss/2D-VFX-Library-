import { useEffect, useRef, useState } from 'react';

/**
 * "Importing" bar at the bottom of the window (spec 4). Driven by the folder scan status of
 * JSON Preview: shown while a scan / indexing runs, then "Done" for 1.8 s.
 * The current loader parses a folder in one go, so files appear when the scan is finished
 * (not one by one) and there is no Cancel.
 */
export function ImportBar({ status, name }: { status: string | null; name: string }) {
  const [phase, setPhase] = useState<'hidden' | 'run' | 'done'>('hidden');
  const [label, setLabel] = useState('');
  const [folder, setFolder] = useState('');
  const wasRunning = useRef(false);
  useEffect(() => {
    if (status) {
      wasRunning.current = true;
      setLabel(status);
      const m = status.match(/"([^"]+)"/);
      if (m) setFolder(m[1]);
      setPhase('run');
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    setPhase('done');
    const t = window.setTimeout(() => setPhase('hidden'), 1800);
    return () => window.clearTimeout(t);
  }, [status]);
  if (phase === 'hidden') return null;
  const count = label.match(/\(([\d,.]+) files\)|([\d,.]+) files/);
  const n = count ? count[1] ?? count[2] : '';
  return (
    <div className={`fx2 fx2-importbar${phase === 'done' ? ' done' : ''}`} role="status">
      {phase === 'done' ? (
        <span className="fx2-imp-ic ok">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
        </span>
      ) : (
        <span className="fx2-imp-ic run" />
      )}
      <b>{phase === 'done' ? 'Done' : 'Importing'}</b>
      <span className="fx2-imp-name">{folder || name ? `folder ${folder || name}` : 'files'}</span>
      <div className="fx2-imp-bar"><i /></div>
      <span className="mono">{phase === 'done' ? 'Every file is ready' : n ? `${n} files` : ''}</span>
      <span className="mono fx2-imp-cur">{phase === 'done' ? '' : label}</span>
    </div>
  );
}
