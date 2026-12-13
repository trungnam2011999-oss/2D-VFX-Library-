import { useEffect, useRef, useState } from 'react';

interface Props {
  /** Folder scan status of JSON Preview: non-null while an import runs. */
  status: string | null;
  name: string;
  /** Skeleton files read so far (determinate bar). */
  progress?: { done: number; total: number; current: string } | null;
  /** One-off message ("Import cancelled · …", "An import is already running"). */
  notice?: string | null;
  onNoticeShown?: () => void;
  onCancel?: () => void;
}

/**
 * "Importing" bar at the bottom of the window (spec 4): spinner, name, progress, x / N, current file,
 * Cancel. Then "Done" (or the cancel notice) for a moment before it slides away.
 * The loader builds the tree when reading is finished, so files appear at the end, not one by one.
 */
export function ImportBar({ status, name, progress, notice, onNoticeShown, onCancel }: Props) {
  const [phase, setPhase] = useState<'hidden' | 'run' | 'done' | 'notice'>('hidden');
  const [label, setLabel] = useState('');
  const [folder, setFolder] = useState('');
  const [msg, setMsg] = useState('');
  const wasRunning = useRef(false);
  const cancelled = useRef(false);

  useEffect(() => {
    if (status) {
      wasRunning.current = true;
      cancelled.current = false;
      setLabel(status);
      const m = status.match(/"([^"]+)"/);
      if (m) setFolder(m[1]);
      setPhase('run');
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    if (cancelled.current) return; // the notice takes over
    setPhase('done');
    const t = window.setTimeout(() => setPhase('hidden'), 1800);
    return () => window.clearTimeout(t);
  }, [status]);

  useEffect(() => {
    if (!notice) return;
    setMsg(notice);
    onNoticeShown?.();
    if (wasRunning.current) return; // shown when the run ends
    setPhase('notice');
    const t = window.setTimeout(() => setPhase((p) => (p === 'notice' ? 'hidden' : p)), 3200);
    return () => window.clearTimeout(t);
  }, [notice, onNoticeShown]);

  // Show the cancel notice once the run has stopped.
  useEffect(() => {
    if (status || !cancelled.current || !msg) return;
    setPhase('notice');
    const t = window.setTimeout(() => setPhase((p) => (p === 'notice' ? 'hidden' : p)), 3200);
    return () => window.clearTimeout(t);
  }, [status, msg]);

  if (phase === 'hidden') return null;
  const det = phase === 'run' && progress && progress.total > 0;
  const pct = det ? Math.round((progress!.done / progress!.total) * 100) : 0;
  const count = label.match(/\(([\d,.]+) files\)|([\d,.]+) files/);
  const n = count ? count[1] ?? count[2] : '';
  const who = folder || name ? `folder ${folder || name}` : 'files';

  if (phase === 'notice') {
    return (
      <div className="fx2 fx2-importbar" role="status">
        <span className="fx2-imp-ic warn">!</span>
        <b>{msg}</b>
      </div>
    );
  }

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
      <span className="fx2-imp-name">{who}</span>
      <div className={`fx2-imp-bar${det ? ' det' : ''}`}>
        <i style={det ? { width: `${pct}%` } : undefined} />
      </div>
      <span className="mono">
        {phase === 'done' ? 'Every file is ready' : det ? `${progress!.done.toLocaleString()} / ${progress!.total.toLocaleString()} JSON` : n ? `${n} files` : ''}
      </span>
      <span className="mono fx2-imp-cur">{phase === 'done' ? '' : det ? progress!.current.split('/').slice(-2).join('/') : label}</span>
      {phase === 'run' && onCancel && (
        <button
          type="button"
          className="fx2-btn"
          onClick={() => {
            cancelled.current = true;
            onCancel();
          }}
        >
          Cancel
        </button>
      )}
    </div>
  );
}
