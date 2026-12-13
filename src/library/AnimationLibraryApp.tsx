import { useState } from 'react';
import { LibraryView } from './LibraryView';
import type { LibraryKind } from './types';

const SUB_TABS: Array<{ kind: LibraryKind; label: string }> = [
  { kind: 'vfx', label: 'VFX' },
  { kind: 'animation', label: 'Animation' },
];

/**
 * "Animation Library" main tab with two sub-tabs. Both use the same LibraryView component,
 * each with its own source folder and its own tags. Both stay mounted so scan results,
 * selection and tags survive switching tabs.
 */
export default function AnimationLibraryApp({
  isActive,
  onOpenJsonPreview,
}: {
  isActive: boolean;
  onOpenJsonPreview?: () => void;
}) {
  const [kind, setKind] = useState<LibraryKind>('vfx');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [counts, setCounts] = useState<Record<LibraryKind, number>>({ vfx: 0, animation: 0 });

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0" style={{ lineHeight: 'normal' }}>
      <div
        style={{
          height: 48,
          boxSizing: 'content-box',
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          background: 'var(--c-0e1117)',
          borderBottom: '1px solid rgba(var(--ov),.08)',
        }}
      >
        <div style={{ display: 'flex', gap: 6 }}>
          {SUB_TABS.map((t) => {
            const on = kind === t.kind;
            return (
              <button
                key={t.kind}
                type="button"
                onClick={() => setKind(t.kind)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '7px 14px',
                  borderRadius: 8,
                  background: on ? 'rgba(var(--acc),.15)' : 'transparent',
                  border: `1px solid ${on ? 'rgba(var(--acc),.5)' : 'transparent'}`,
                  color: on ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)',
                  fontSize: 13,
                  fontWeight: on ? 700 : 600,
                }}
              >
                {t.label}
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, opacity: 0.85 }}>
                  {counts[t.kind]}
                </span>
              </button>
            );
          })}
        </div>
        <div ref={setSlot} />
      </div>

      {SUB_TABS.map((t) => (
        <div key={t.kind} className={kind === t.kind ? 'flex-1 flex min-h-0' : 'hidden'}>
          <LibraryView
            kind={t.kind}
            isActive={isActive && kind === t.kind}
            statusSlot={slot}
            onCount={(n) => setCounts((c) => (c[t.kind] === n ? c : { ...c, [t.kind]: n }))}
            onOpenJsonPreview={onOpenJsonPreview}
          />
        </div>
      ))}
    </div>
  );
}
