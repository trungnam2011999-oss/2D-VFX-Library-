import { useEffect, useState } from 'react';
import { FxStackMark } from './Brand';

export type Workspace = 'spine' | 'library';

interface Props {
  /** The start-up load of the default folder has finished. */
  dataReady: boolean;
  /** Label of the data being loaded / loaded, e.g. "Pack_01 · 12 skeletons". */
  dataLabel: string;
  libraryCount: number;
  previewLast: string;
  libraryLast: string;
  onChoose: (ws: Workspace, mode: 'previous' | 'new') => void;
}

/** Start-up screen (spec 2): Loading app → Loading data → Choose workspace. */
export function BootScreen({ dataReady, dataLabel, libraryCount, previewLast, libraryLast, onChoose }: Props) {
  const [step, setStep] = useState(1);
  const [pct, setPct] = useState(0);
  const [open, setOpen] = useState<Workspace | null>(null);

  // 1. app: fonts + first paint, the bar goes to ~38 %.
  useEffect(() => {
    let alive = true;
    const t0 = performance.now();
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready ?? Promise.resolve();
    const tick = () => {
      if (!alive) return;
      setPct((p) => Math.min(38, p + 3));
      if (performance.now() - t0 < 500) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    void Promise.all([fonts, new Promise((r) => setTimeout(r, 500))]).then(() => {
      if (!alive) return;
      setPct(38);
      setStep(2);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 2. data: creeps towards 92 % until the default folder is loaded, then 100 %.
  useEffect(() => {
    if (step !== 2) return;
    if (dataReady) {
      setPct(100);
      const t = window.setTimeout(() => setStep(3), 450);
      return () => window.clearTimeout(t);
    }
    const id = window.setInterval(() => setPct((p) => Math.min(92, p + (92 - p) * 0.08)), 120);
    return () => window.clearInterval(id);
  }, [step, dataReady]);

  const dot = (n: number) =>
    step > n ? (
      <span className="fx2-boot-dot done" aria-label="done">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
      </span>
    ) : step === n ? (
      <span className="fx2-boot-dot run" aria-label="running" />
    ) : (
      <span className="fx2-boot-dot" />
    );

  const card = (ws: Workspace) => {
    const isOpen = open === ws;
    const hidden = open !== null && !isOpen;
    if (hidden) return null;
    return (
      <div className={`fx2-boot-card${isOpen ? ' open' : ''}`}>
        <button type="button" className="fx2-boot-cardhd" onClick={() => setOpen(isOpen ? null : ws)} aria-expanded={isOpen}>
          <b>{ws === 'spine' ? 'Preview VFX' : 'Library'}</b>
          <span>
            {ws === 'spine'
              ? 'Open JSON, PNG sequences and images; check animations; render thumbnails or sequences.'
              : 'Browse packs by folder or tag, search, preview and import into Spine.'}
          </span>
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
            {ws === 'spine' ? (
              <>
                <span className="fx2-ftk json">JSON</span>
                <span className="fx2-ftk seq">PNG SEQ</span>
                <span className="fx2-ftk img">IMAGE</span>
              </>
            ) : (
              libraryCount > 0 && <span className="fx2-chipline">{libraryCount.toLocaleString()} FX</span>
            )}
          </span>
        </button>
        {isOpen && (
          <div className="fx2-boot-opts">
            <button type="button" onClick={() => onChoose(ws, 'previous')} autoFocus>
              <b>Load previous workspace</b>
              <span>{ws === 'spine' ? previewLast : libraryLast}</span>
            </button>
            <button type="button" onClick={() => onChoose(ws, 'new')}>
              <b>New workspace</b>
              <span>{ws === 'spine' ? 'Start empty: open a folder or files' : 'Choose a Library folder or import packs'}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fx2 fx2-boot" role="dialog" aria-label="Starting FXStack">
      <div className="fx2-boot-in">
        <div className="fx2-boot-logo">
          <FxStackMark size={36} />
          <b>FXStack</b>
        </div>
        <ol className="fx2-boot-steps">
          <li className={step >= 1 ? 'on' : ''}>{dot(1)} Loading app <small>interface, icons, Spine runtime</small></li>
          <li className={step >= 2 ? 'on' : ''}>{dot(2)} Loading data <small>{dataLabel}</small></li>
          <li className={step >= 3 ? 'on' : ''}>{dot(3)} Choose workspace</li>
        </ol>
        {step < 3 ? (
          <div className="fx2-boot-bar" aria-label={`${Math.round(pct)}%`}>
            <i style={{ width: `${pct}%` }} />
          </div>
        ) : (
          <div className="fx2-boot-cards">
            {card('spine')}
            {card('library')}
          </div>
        )}
      </div>
    </div>
  );
}
