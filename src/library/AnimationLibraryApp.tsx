import { useEffect, useState } from 'react';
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
  headerSlot,
  onOpenJsonPreview,
  onRenderMissing,
  setupRequest,
  onSummary,
}: {
  /** Boot screen "New workspace" for the Library. */
  setupRequest?: number;
  /** Number of VFX cards, for the boot screen. */
  onSummary?: (vfx: number) => void;
  isActive: boolean;
  /** Packs + Rescan of the visible library go into the app header. */
  headerSlot?: HTMLElement | null;
  onOpenJsonPreview?: () => void;
  onRenderMissing?: (pack: FileSystemDirectoryHandle, dirs: string[]) => void;
}) {
  const [kind, setKind] = useState<LibraryKind>('vfx');
  const [counts, setCounts] = useState<Record<LibraryKind, number>>({ vfx: 0, animation: 0 });
  useEffect(() => onSummary?.(counts.vfx), [counts.vfx, onSummary]);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0" style={{ lineHeight: 'normal' }}>
      {SUB_TABS.map((t) => (
        <div key={t.kind} className={kind === t.kind ? 'flex-1 flex min-h-0' : 'hidden'}>
          <LibraryView
            kind={t.kind}
            isActive={isActive && kind === t.kind}
            headerSlot={kind === t.kind ? headerSlot : null}
            kinds={SUB_TABS.map((s) => ({ ...s, count: counts[s.kind] }))}
            onSwitchKind={setKind}
            onCount={(n) => setCounts((c) => (c[t.kind] === n ? c : { ...c, [t.kind]: n }))}
            onOpenJsonPreview={onOpenJsonPreview}
            onRenderMissing={onRenderMissing}
            setupRequest={kind === t.kind ? setupRequest : undefined}
          />
        </div>
      ))}
    </div>
  );
}
