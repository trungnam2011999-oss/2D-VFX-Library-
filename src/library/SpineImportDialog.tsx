/**
 * Import to Spine: puts the selected FX into a Spine project, as a new skeleton (A) or merged into one of the
 * project's skeletons (B). The work is done by tools/spine_merge.py with the Spine CLI (desktop app only).
 * Two targets:
 *  - "Open in Spine": the project open in the Spine editor (found from the Spine window). It must be saved first; the
 *    file is rewritten (the old one is kept as a backup) and Spine is asked to open it again.
 *  - "Choose a file": any .spine project; it is not changed, the result is a new .spine file next to it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpineEnv, SpineOpenProject, SpinestageNative as SpineNative } from './native';

const mono = "'JetBrains Mono', monospace";
const LS_TARGET = 'spinestage_spine_target';
const LS_MODE = 'spinestage_spine_mode';
const LS_EXE = 'spinestage_spine_exe';
const LS_WHERE = 'spinestage_spine_where';
const LS_REPLACE = 'spinestage_spine_replace';

const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k) ?? '';
    } catch {
      return '';
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
};

const vkey = (v: string) => (v.match(/\d+/g) ?? []).slice(0, 3).map(Number);
const cmpVer = (a: string, b: string) => {
  const x = vkey(a);
  const y = vkey(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const stem = (p: string) => baseName(p).replace(/\.[^.]+$/, '');
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'fx';

type Info = { state: 'idle' | 'loading' | 'ok' | 'error'; version?: string; skeletons?: string[]; error?: string };

const card: React.CSSProperties = {
  width: 640,
  maxWidth: 'calc(100vw - 48px)',
  maxHeight: 'calc(100vh - 64px)',
  boxSizing: 'border-box',
  padding: 22,
  borderRadius: 16,
  background: 'var(--c-171b24)',
  border: '1px solid rgba(var(--ov),.16)',
  boxShadow: '0 24px 64px rgba(0,0,0,.6)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  fontSize: 13,
  color: 'var(--c-f1f5f9)',
  overflow: 'auto',
};
const box: React.CSSProperties = { padding: '10px 12px', borderRadius: 10, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)' };
const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-94a3b8)' };
const btn = (primary = false, disabled = false): React.CSSProperties => ({
  padding: '8px 14px',
  background: primary ? 'var(--c-f97316)' : 'transparent',
  border: primary ? 0 : '1px solid rgba(var(--ov),.14)',
  borderRadius: 8,
  color: primary ? 'var(--c-0b0d11)' : 'var(--c-e2e8f0)',
  fontSize: 13,
  fontWeight: primary ? 700 : 600,
  opacity: disabled ? 0.45 : 1,
  cursor: disabled ? 'not-allowed' : 'pointer',
});
const input: React.CSSProperties = {
  padding: '6px 9px',
  background: 'var(--c-0b0d11)',
  border: '1px solid rgba(var(--ov),.14)',
  borderRadius: 7,
  color: 'var(--c-f1f5f9)',
  fontSize: 13,
  outline: 'none',
};

function Spinner() {
  return <span className="lib-spinner" aria-hidden="true" />;
}

export function SpineImportDialog(props: {
  native: SpineNative;
  /** absolute path of the FX skeleton file (.json / .skel) */
  source: string;
  fxName: string;
  onClose(): void;
  onRevealFile(p: string): void;
  onOpenFile(p: string): void;
}) {
  const { native, source, fxName } = props;
  const [spineExe, setSpineExe] = useState(() => ls.get(LS_EXE));
  const [env, setEnv] = useState<SpineEnv | null>(null);
  const [fileTarget, setFileTarget] = useState(() => ls.get(LS_TARGET));
  const canWatch = !!native.spineOpenProject;
  const [where, setWhere] = useState<'open' | 'file'>(() => (canWatch && ls.get(LS_WHERE) !== 'file' ? 'open' : 'file'));
  const [open, setOpen] = useState<SpineOpenProject | null>(null);
  const openReady = where === 'open' && !!open?.running && !!open.path;
  const target = where === 'open' ? (openReady ? open!.path! : '') : fileTarget;
  // re-read the project after each save in Spine (its skeletons may have changed)
  const targetKey = where === 'open' ? `${target}|${open?.mtime ?? 0}` : target;
  const [mode, setMode] = useState<'skeleton' | 'merge'>(() => (ls.get(LS_MODE) === 'merge' ? 'merge' : 'skeleton'));
  const [src, setSrc] = useState<Info>({ state: 'idle' });
  const [tgt, setTgt] = useState<Info>({ state: 'idle' });
  const [targetSkel, setTargetSkel] = useState('');
  const [wrap, setWrap] = useState(true);
  const [wrapName, setWrapName] = useState(() => `FX_${safe(fxName)}`);
  const [mergeAnims, setMergeAnims] = useState(false);
  /** B: put the FX into the chosen skeleton itself (the project is rebuilt) instead of adding <skeleton>_<fx> */
  const [replace, setReplace] = useState(() => ls.get(LS_REPLACE) === '1');
  // Prepared in the background (FX at the project's version, project exported): Import then starts Spine once
  const [prep, setPrep] = useState<{ key: string; state: 'running' | 'ready' | 'failed'; cached?: boolean }>({ key: '', state: 'failed' });
  const prepRef = useRef<{ key: string; promise: Promise<string | undefined> } | null>(null);
  const [phase, setPhase] = useState<'form' | 'running' | 'done' | 'failed'>('form');
  // B (merge) without "into itself": the skeleton the FX was merged from, for the "finish in Spine" note
  const [copiedFrom, setCopiedFrom] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<{ output?: string; skeleton?: string; version?: string; images?: number; error?: string; inPlace?: boolean; backup?: string; reloaded?: boolean }>({});
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void native.spineEnv?.(spineExe || undefined).then(setEnv);
  }, [native, spineExe]);

  // Source version (fast: read from the file, no Spine start)
  useEffect(() => {
    let off = false;
    setSrc({ state: 'loading' });
    void native.spineInfo?.(source, spineExe || undefined).then((r) => {
      if (off) return;
      setSrc(r.error || r.ok === false ? { state: 'error', error: r.error } : { state: 'ok', version: r.version });
    });
    return () => {
      off = true;
    };
  }, [native, source, spineExe]);

  // The project open in Spine: checked every 2 s while the form is shown (window title: cheap, Spine is not touched)
  useEffect(() => {
    if (where !== 'open' || phase !== 'form' || !native.spineOpenProject) return;
    let off = false;
    let timer = 0;
    const tick = async () => {
      const r = await native.spineOpenProject!().catch(() => ({ running: false }) as SpineOpenProject);
      if (off) return;
      setOpen((cur) => (cur && JSON.stringify(cur) === JSON.stringify(r) ? cur : r));
      timer = window.setTimeout(() => void tick(), 2000);
    };
    void tick();
    return () => {
      off = true;
      window.clearTimeout(timer);
    };
  }, [native, where, phase]);

  // Target project: version and skeletons (starts the Spine CLI: a few seconds)
  useEffect(() => {
    if (!target) return setTgt({ state: 'idle' });
    let off = false;
    setTgt({ state: 'loading' });
    void native.spineInfo?.(target, spineExe || undefined).then((r) => {
      if (off) return;
      if (r.error || r.ok === false) return setTgt({ state: 'error', error: r.error });
      setTgt({ state: 'ok', version: r.version, skeletons: r.skeletons ?? [] });
      setTargetSkel((cur) => (cur && r.skeletons?.includes(cur) ? cur : r.skeletons?.[0] ?? ''));
    });
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, targetKey, spineExe]);

  useEffect(() => {
    if (phase !== 'running') return;
    return native.onSpineLog?.((line) => setLog((l) => [...l.slice(-200), line]));
  }, [native, phase]);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  const versionNote = useMemo(() => {
    if (src.state !== 'ok' || tgt.state !== 'ok' || !src.version || !tgt.version) return null;
    const c = cmpVer(src.version, tgt.version);
    if (c > 0) return { ok: false, text: `The FX is Spine ${src.version}, newer than the project (${tgt.version}). Spine cannot lower a version.` };
    if (c < 0) return { ok: true, text: `The FX (Spine ${src.version}) is upgraded to ${tgt.version}.` };
    return { ok: true, text: `Same version: Spine ${tgt.version}.` };
  }, [src, tgt]);

  const missing = env && (!env.python ? 'Python 3' : !env.spine ? 'Spine' : !env.script ? 'tools/spine_merge.py' : null);
  const output = target ? `${dirName(target)}${target.includes('\\') ? '\\' : '/'}${stem(target)}_${safe(fxName)}.spine` : '';
  const canRun =
    phase === 'form' &&
    !!target &&
    tgt.state === 'ok' &&
    src.state === 'ok' &&
    !!versionNote?.ok &&
    !missing &&
    (where === 'file' || (openReady && !open?.dirty)) &&
    (mode === 'skeleton' || !!targetSkel);
  // the open Spine project has unsaved changes: Import stays clickable, shakes the dialog and turns the save line red
  const saveBlocked =
    !canRun &&
    phase === 'form' &&
    where === 'open' &&
    openReady &&
    !!open?.dirty &&
    !missing;
  const [nudged, setNudged] = useState(false);
  const [shake, setShake] = useState(false);
  useEffect(() => {
    if (!open?.dirty) setNudged(false);
  }, [open?.dirty]);
  const nudge = () => {
    setNudged(true);
    setShake(false);
    requestAnimationFrame(() => setShake(true));
  };

  const pickTarget = async () => {
    const p = await native.pickSpineFile?.('project');
    if (p) {
      setFileTarget(p);
      ls.set(LS_TARGET, p);
    }
  };
  const chooseWhere = (w: 'open' | 'file') => {
    setWhere(w);
    ls.set(LS_WHERE, w);
  };
  /** Spine is not open: pick a project and open it in Spine; the dialog then finds it. */
  const openProjectInSpine = async () => {
    const p = await native.pickSpineFile?.('project');
    if (p) await native.openInSpine?.(p, spineExe || undefined);
  };
  const pickExe = async () => {
    const p = await native.pickSpineFile?.('exe');
    if (p) {
      setSpineExe(p);
      ls.set(LS_EXE, p);
    }
  };

  const prepKey = src.state === 'ok' && tgt.state === 'ok' && versionNote?.ok && !missing && target ? `${source}|${targetKey}|${tgt.version}` : '';
  useEffect(() => {
    if (!prepKey || !native.spinePrepare || phase !== 'form' || prepRef.current?.key === prepKey) return;
    const key = prepKey;
    setPrep({ key, state: 'running' });
    const promise = native
      .spinePrepare({ source, target, version: tgt.version!, targetSkeletons: tgt.skeletons }, spineExe || undefined)
      .then((r) => {
        if (prepRef.current?.key === key) setPrep({ key, state: r.ok && r.manifest ? 'ready' : 'failed', cached: r.cached });
        return r.ok ? r.manifest : undefined;
      })
      .catch(() => {
        if (prepRef.current?.key === key) setPrep({ key, state: 'failed' });
        return undefined;
      });
    prepRef.current = { key, promise };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepKey, phase]);

  const run = async () => {
    if (!canRun || !native.spineImport) return;
    ls.set(LS_MODE, mode);
    ls.set(LS_REPLACE, replace ? '1' : '');
    setLog([]);
    setPhase('running');
    // wait for the background preparation when it is still running (it is the slow part)
    const prepared = prepRef.current && prepRef.current.key === prepKey ? await prepRef.current.promise : undefined;
    const r = await native.spineImport(
      {
        source,
        target,
        output,
        inPlace: where === 'open',
        mode,
        version: tgt.version,
        targetSkeleton: mode === 'merge' ? targetSkel : undefined,
        wrapBone: mode === 'merge' && wrap ? wrapName.trim() || undefined : undefined,
        mergeAnims: mode === 'merge' ? mergeAnims : undefined,
        skeletonName: mode === 'skeleton' ? safe(fxName) : undefined,
        replace: mode === 'merge' ? replace : undefined,
        prepared,
        targetSkeletons: tgt.skeletons,
      },
      spineExe || undefined
    );
    setCopiedFrom(mode === 'merge' && !replace ? targetSkel : '');
    setResult(r);
    setPhase(r.ok ? 'done' : 'failed');
  };

  const modeCard = (m: 'skeleton' | 'merge', title: string, body: string, letter: string) => {
    const on = mode === m;
    return (
      <button
        type="button"
        className="lib-choice"
        aria-pressed={on}
        onClick={() => setMode(m)}
        style={{
          flex: 1,
          textAlign: 'left',
          padding: 12,
          borderRadius: 12,
          background: on ? 'rgba(var(--acc),.10)' : 'var(--c-0b0d11)',
          border: `1px solid ${on ? 'rgba(var(--acc),.6)' : 'rgba(var(--ov),.08)'}`,
          color: 'var(--c-f1f5f9)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          <span
            style={{ width: 20, height: 20, borderRadius: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: mono, fontSize: 11, background: on ? 'var(--c-f97316)' : 'var(--c-171b24)', color: on ? 'var(--c-0b0d11)' : 'var(--c-94a3b8)' }}
          >
            {letter}
          </span>
          {title}
        </span>
        <span style={{ fontSize: 12, color: 'var(--c-94a3b8)', lineHeight: 1.45 }}>{body}</span>
      </button>
    );
  };

  const busy = phase === 'running';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(7,8,11,.72)' }} onClick={() => !busy && props.onClose()}>
      <div
        role="dialog"
        aria-label="Import to Spine"
        className={shake ? 'lib-shake' : undefined}
        onAnimationEnd={() => setShake(false)}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && !busy && props.onClose()} style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: 'none', width: 40, height: 40, boxSizing: 'border-box', borderRadius: 10, background: 'rgba(var(--acc),.14)', border: '1px solid rgba(var(--acc),.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--c-fb923c)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontWeight: 600, fontSize: 18 }}>Import to Spine</div>
            <div style={{ fontSize: 12, color: 'var(--c-94a3b8)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={source}>
              {fxName} · <span style={{ fontFamily: mono }}>{baseName(source)}</span>{' '}
              {src.state === 'loading' ? <Spinner /> : src.version ? <span style={{ fontFamily: mono, color: 'var(--c-cbd5e1)' }}>Spine {src.version}</span> : null}
            </div>
          </div>
        </div>

        {phase === 'form' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ ...label, flex: 1 }}>Spine project</span>
                {canWatch && (
                  <div role="tablist" aria-label="Import into" style={{ display: 'flex', padding: 3, gap: 2, borderRadius: 9, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.08)' }}>
                    {(
                      [
                        ['open', 'Current Project'],
                        ['file', 'Choose Another Project'],
                      ] as const
                    ).map(([w, t]) => (
                      <button
                        key={w}
                        type="button"
                        role="tab"
                        aria-selected={where === w}
                        className="lib-choice"
                        onClick={() => chooseWhere(w)}
                        style={{ padding: '4px 10px', borderRadius: 7, border: 0, fontSize: 12, fontWeight: 600, background: where === w ? 'var(--c-f97316)' : 'transparent', color: where === w ? 'var(--c-0b0d11)' : 'var(--c-cbd5e1)' }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {where === 'open' && !openReady ? (
                <div key="wait" style={{ ...box, borderColor: 'rgba(252,211,77,.35)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--c-fcd34d)', lineHeight: 1.5 }}>
                    {!open ? (
                      <span style={{ color: 'var(--c-94a3b8)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Spinner /> Looking for Spine…
                      </span>
                    ) : open.supported === false ? (
                      'Finding the project open in Spine works on Windows only. Choose the .spine file instead.'
                    ) : !open.running ? (
                      <>
                        <b>Spine is not open.</b> Open your project in Spine: this dialog finds it by itself.
                      </>
                    ) : !open.name ? (
                      <>
                        <b>No project is open in Spine.</b> Open your project there (File › Open): this dialog finds it by itself.
                      </>
                    ) : (
                      <>
                        <b>{open.name}.spine</b> is open in Spine, but its folder is not known. Save it once in Spine (Ctrl+S), or choose the file.
                      </>
                    )}
                  </div>
                  {open && open.supported !== false && !open.running && native.openInSpine && (
                    <button type="button" className="lib-btn" style={btn()} onClick={() => void openProjectInSpine()}>
                      Open a project in Spine…
                    </button>
                  )}
                  {open && (open.supported === false || (open.running && open.name && !open.path)) && (
                    <button type="button" className="lib-btn" style={btn()} onClick={() => chooseWhere('file')}>
                      Choose Another Project
                    </button>
                  )}
                </div>
              ) : (
                <div key="project" style={{ ...box, borderColor: 'rgba(var(--ov),.08)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 8 }} title={target}>
                      {where === 'open' && <span style={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', background: open?.dirty ? 'var(--c-fcd34d)' : 'var(--c-4ade80)' }} />}
                      {target ? baseName(target) : 'No project chosen'}
                    </div>
                    <div style={{ fontSize: 12, color: tgt.state === 'error' ? 'var(--c-fca5a5)' : 'var(--c-94a3b8)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      {tgt.state === 'loading' && (
                        <>
                          <Spinner /> Reading the project with Spine…
                        </>
                      )}
                      {tgt.state === 'ok' && (
                        <span style={{ fontFamily: mono }}>
                          Spine {tgt.version} · {tgt.skeletons?.length ?? 0} skeleton{tgt.skeletons?.length === 1 ? '' : 's'}
                          {where === 'open' ? ' · open in Spine' : ''}
                        </span>
                      )}
                      {tgt.state === 'error' && <span style={{ whiteSpace: 'pre-wrap' }}>{tgt.error}</span>}
                      {tgt.state === 'idle' && 'Pick the .spine project to import into.'}
                    </div>
                  </div>
                  {where === 'file' && (
                    <button type="button" className="lib-btn" style={btn()} onClick={() => void pickTarget()}>
                      {target ? 'Change…' : 'Choose…'}
                    </button>
                  )}
                </div>
              )}
              {where === 'open' && openReady && (
                <div
                  role="status"
                  style={{
                    ...box,
                    fontSize: 12,
                    lineHeight: 1.5,
                    borderColor: open?.dirty ? (nudged ? 'rgba(239,68,68,.7)' : 'rgba(252,211,77,.45)') : 'rgba(74,222,128,.3)',
                    color: open?.dirty ? (nudged ? 'var(--c-f87171)' : 'var(--c-fcd34d)') : 'var(--c-86efac)',
                    background: open?.dirty ? (nudged ? 'rgba(239,68,68,.1)' : 'rgba(252,211,77,.06)') : 'var(--c-0b0d11)',
                    transition: 'color .2s, border-color .2s, background .2s',
                  }}
                >
                  {open?.dirty ? (
                    <>
                      <b>Save your project in Spine first (Ctrl+S).</b> It has unsaved changes: the import writes into the saved file, then Spine
                      opens it again, so anything not saved would be lost. Import unlocks as soon as it is saved.
                    </>
                  ) : (
                    <>✓ Saved in Spine. The import writes into this project and Spine opens it again; the current file is kept as a backup.</>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={label}>How</span>
              <div style={{ display: 'flex', gap: 10 }}>
                {modeCard('skeleton', 'Add as a new skeleton', 'The FX keeps its own skeleton in the project. Copy its keys onto your character in Spine.', 'A')}
                {modeCard('merge', 'Merge into a skeleton', 'Bones, slots and animations of the FX go into one of the project skeletons (an animation with the same name gets 1, 2…).', 'B')}
              </div>
            </div>

            {mode === 'merge' && (
              <div style={{ ...box, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 120, color: 'var(--c-cbd5e1)' }}>Into skeleton</span>
                  <select value={targetSkel} onChange={(e) => setTargetSkel(e.target.value)} disabled={tgt.state !== 'ok'} style={{ ...input, flex: 1 }}>
                    {(tgt.skeletons ?? []).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <div role="radiogroup" aria-label="Where the merged skeleton goes" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(
                    [
                      [false, `Add as a new skeleton ${targetSkel || 'skeleton'}_${stem(source)} (${targetSkel || 'the skeleton'} stays as it is)`],
                      [true, `Into ${targetSkel || 'the skeleton'} itself (no new skeleton)`],
                    ] as const
                  ).map(([v, t]) => (
                    <label key={String(v)} style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--c-cbd5e1)' }}>
                      <input type="radio" name="spine-replace" checked={replace === v} onChange={() => setReplace(v)} />
                      {t}
                    </label>
                  ))}
                  {replace && (
                    <span style={{ fontSize: 12, color: 'var(--c-fcd34d)', lineHeight: 1.5, paddingLeft: 24 }}>
                      Spine cannot change a skeleton from outside, so the project is rebuilt from the data of its skeletons. Keys,
                      bones, slots, skins and images are kept; Spine-only settings (hidden slots or bones, views, pack settings) are
                      not. The current file is kept as a backup.
                    </span>
                  )}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 120, color: 'var(--c-cbd5e1)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Parent bone
                  </span>
                  <input value={wrapName} onChange={(e) => setWrapName(e.target.value)} disabled={!wrap} style={{ ...input, flex: 1, opacity: wrap ? 1 : 0.5 }} />
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--c-cbd5e1)' }}>
                  <input type="checkbox" checked={mergeAnims} onChange={(e) => setMergeAnims(e.target.checked)} />
                  Animations with the same name: merge their keys (otherwise the FX one is renamed: action1, action2…)
                </label>
              </div>
            )}

            {versionNote && (
              <div style={{ fontSize: 12, color: versionNote.ok ? 'var(--c-86efac)' : 'var(--c-fca5a5)' }}>
                {versionNote.ok ? '✓ ' : '✕ '}
                {versionNote.text}
              </div>
            )}
            {prepKey && prep.key === prepKey && prep.state !== 'failed' && (
              <div role="status" style={{ fontSize: 12, color: prep.state === 'ready' ? 'var(--c-86efac)' : 'var(--c-94a3b8)', display: 'flex', alignItems: 'center', gap: 6 }}>
                {prep.state === 'running' ? (
                  <>
                    <Spinner /> Getting the FX ready in the background…
                  </>
                ) : (
                  <>✓ Ready{prep.cached ? ' (prepared before)' : ''}: the import takes a few seconds.</>
                )}
              </div>
            )}
            {src.state === 'error' && <div style={{ fontSize: 12, color: 'var(--c-fca5a5)', whiteSpace: 'pre-wrap' }}>{src.error}</div>}
            {target && where === 'open' && (
              <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
                {mode === 'skeleton'
                  ? `Adds the skeleton ${safe(fxName)} to ${baseName(target)}. The FX images are copied into the images folder the project uses.`
                  : replace
                    ? `Puts the FX into ${targetSkel || 'the skeleton'} in ${baseName(target)}. The FX images are copied into the images folder the project uses.`
                    : `Adds ${targetSkel || 'the skeleton'}_${stem(source)} (the merged skeleton) to ${baseName(target)}; ${targetSkel || 'the skeleton'} itself is not changed. The FX images are copied into the images folder the project uses.`}
              </div>
            )}
            {target && where === 'file' && (
              <div style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>
                Saved as <span style={{ fontFamily: mono, color: 'var(--c-cbd5e1)' }}>{baseName(output)}</span> next to the project
                . The FX images are copied into the images folder the project uses. Your project file is not changed.
              </div>
            )}
            {missing && (
              <div style={{ ...box, borderColor: 'rgba(252,211,77,.35)', color: 'var(--c-fcd34d)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1 }}>{missing} was not found on this computer. {missing === 'Python 3' ? 'Install it from python.org (tick "Add to PATH").' : ''}</span>
                {missing === 'Spine' && (
                  <button type="button" className="lib-btn" style={btn()} onClick={() => void pickExe()}>
                    Locate Spine.com…
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {phase !== 'form' && (
          <div ref={logRef} style={{ ...box, height: 200, overflow: 'auto', fontFamily: mono, fontSize: 11, lineHeight: 1.6, color: 'var(--c-94a3b8)', whiteSpace: 'pre-wrap' }}>
            {log.length === 0 && busy ? 'Starting Spine…' : log.join('\n')}
          </div>
        )}
        {phase === 'done' && (
          <div style={{ ...box, borderColor: 'rgba(74,222,128,.35)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ color: 'var(--c-86efac)', fontWeight: 700 }}>
              Done: skeleton {result.skeleton} (Spine {result.version}){result.images ? `, ${result.images} images copied` : ''}
              {result.inPlace ? ` → ${baseName(result.output ?? '')}` : ''}.
            </span>
            <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--c-cbd5e1)', wordBreak: 'break-all' }}>{result.output}</span>
            {copiedFrom && result.skeleton && result.skeleton !== copiedFrom && (
              <div style={{ margin: '6px 0 2px', padding: '10px 12px', borderRadius: 8, background: 'rgba(var(--acc),.1)', border: '1px solid rgba(var(--acc),.35)', fontSize: 12, lineHeight: 1.55, color: 'var(--c-e2e8f0)' }}>
                <b style={{ color: 'var(--ink-hi)' }}>
                  New skeleton {result.skeleton}: a copy of {copiedFrom} with the FX inside.
                </b>{' '}
                All animations, bones, slots, skins and images of {copiedFrom} are in it. {copiedFrom} itself was not changed.
                <div style={{ marginTop: 6, fontWeight: 600, color: 'var(--ink-hi)' }}>To finish, in Spine:</div>
                <ol style={{ margin: '2px 0 0', paddingLeft: 20, listStyle: 'decimal' }}>
                  <li>Delete the old skeleton {copiedFrom}.</li>
                  <li>Rename {result.skeleton} to {copiedFrom} (double-click its name).</li>
                  <li>Save the project (Ctrl+S).</li>
                </ol>
              </div>
            )}
            {result.inPlace && (
              <span style={{ fontSize: 12, color: 'var(--c-cbd5e1)', lineHeight: 1.5 }}>
                {result.reloaded
                  ? 'Spine is opening the project again. If it still shows the old version, use File › Open Recent and pick this project (do not save the old one).'
                  : 'Open the project again in Spine to see the FX (File › Open Recent). Do not save the old one over it.'}
                {result.backup && (
                  <>
                    {' '}
                    Previous file: <span style={{ fontFamily: mono, wordBreak: 'break-all' }}>{result.backup}</span>
                  </>
                )}
              </span>
            )}
          </div>
        )}
        {phase === 'failed' && <div style={{ ...box, borderColor: 'rgba(239,68,68,.4)', color: 'var(--c-fca5a5)', whiteSpace: 'pre-wrap', fontSize: 12 }}>{result.error}</div>}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end' }}>
          {busy && (
            <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--c-94a3b8)', fontSize: 12 }}>
              <Spinner /> Working with Spine… this can take a minute.
            </span>
          )}
          {busy ? (
            <button type="button" className="lib-btn" style={btn()} onClick={() => void native.spineCancel?.()}>
              Stop
            </button>
          ) : phase === 'done' && result.output ? (
            <>
              <button type="button" className="lib-btn" style={btn()} onClick={() => props.onRevealFile(result.output!)}>
                Show in Explorer
              </button>
              <button type="button" className="lib-btn" style={btn()} onClick={props.onClose}>
                Close
              </button>
              <button
                type="button"
                className="lib-btn"
                style={btn(true)}
                onClick={() => (native.openInSpine ? void native.openInSpine(result.output!, spineExe || undefined) : props.onOpenFile(result.output!))}
              >
                {result.inPlace ? 'Reopen in Spine' : 'Open in Spine'}
              </button>
            </>
          ) : (
            <>
              {phase === 'failed' && (
                <button type="button" className="lib-btn" style={btn()} onClick={() => setPhase('form')}>
                  Back
                </button>
              )}
              <button type="button" className="lib-btn" style={btn()} onClick={props.onClose}>
                {phase === 'failed' ? 'Close' : 'Cancel'}
              </button>
              {phase === 'form' && (
                <button
                  type="button"
                  className="lib-btn"
                  style={btn(true, !canRun)}
                  disabled={!canRun && !saveBlocked}
                  title={saveBlocked ? 'Save the project in Spine first (Ctrl+S)' : undefined}
                  onClick={() => (saveBlocked ? nudge() : void run())}
                >
                  Import
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
