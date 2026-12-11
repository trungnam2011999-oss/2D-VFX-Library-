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
export default function AnimationLibraryApp({ isActive }: { isActive: boolean }) {
  const [kind, setKind] = useState<LibraryKind>('vfx');

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0">
      <div className="flex items-center gap-1 px-6 py-2 border-b border-white/[0.08] bg-[#0E1117] shrink-0">
        {SUB_TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            onClick={() => setKind(t.kind)}
            className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              kind === t.kind
                ? 'bg-orange-500/15 text-orange-200 border border-orange-500/40'
                : 'text-slate-400 hover:text-slate-100 border border-transparent'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {SUB_TABS.map((t) => (
        <div key={t.kind} className={kind === t.kind ? 'flex-1 flex min-h-0' : 'hidden'}>
          <LibraryView kind={t.kind} isActive={isActive && kind === t.kind} />
        </div>
      ))}
    </div>
  );
}
