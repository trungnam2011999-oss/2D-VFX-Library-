import React, { useEffect, useRef, useState } from 'react';
import { Columns2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { BackdropMode, PreviewBlendMode, VfxSequence } from '../types/vfx';
import { ActiveSequenceFramePool, DecodedFrameEntry } from '../utils/lruMediaCache';
import { StudioSlider } from '../../components/StudioSlider';

interface MultiCompareModalProps {
  isOpen: boolean;
  sequences: VfxSequence[];
  onRemoveSequence: (id: string) => void;
  onClose: () => void;
}

interface CompareTileProps {
  sequence: VfxSequence;
  globalFrame: number;
  backdrop: BackdropMode;
  blendMode: PreviewBlendMode;
  onRemove: () => void;
}

const CompareTile: React.FC<CompareTileProps> = ({
  sequence,
  globalFrame,
  backdrop,
  blendMode,
  onRemove,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const poolRef = useRef<ActiveSequenceFramePool>(new ActiveSequenceFramePool(48));
  const [entry, setEntry] = useState<DecodedFrameEntry | null>(null);

  const count = Math.max(1, sequence.frames.length);
  const idx = globalFrame % count;

  useEffect(() => {
    poolRef.current.reset();
    return () => poolRef.current.reset();
  }, [sequence.id]);

  useEffect(() => {
    let cancelled = false;
    const f = sequence.frames[idx];
    if (!f) return;
    poolRef.current.load(idx, f).then((res) => {
      if (!cancelled && res) setEntry(res);
    });
    const nextIdx = (idx + 1) % count;
    if (sequence.frames[nextIdx]) {
      void poolRef.current.load(nextIdx, sequence.frames[nextIdx]);
    }
    return () => {
      cancelled = true;
    };
  }, [sequence.frames, idx, count]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !entry) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 440;
    const h = 300;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);
    if (backdrop === 'black') {
      ctx.fillStyle = '#07080B';
      ctx.fillRect(0, 0, w, h);
    } else if (backdrop === 'white') {
      ctx.fillStyle = '#F3F4F6';
      ctx.fillRect(0, 0, w, h);
    } else if (backdrop === 'gray') {
      ctx.fillStyle = '#4B5563';
      ctx.fillRect(0, 0, w, h);
    } else if (backdrop === 'green') {
      ctx.fillStyle = '#15803D';
      ctx.fillRect(0, 0, w, h);
    }

    const scale = Math.min((w - 24) / entry.width, (h - 24) / entry.height);
    const dw = entry.width * scale;
    const dh = entry.height * scale;
    ctx.save();
    if (blendMode === 'additive') ctx.globalCompositeOperation = 'lighter';
    else if (blendMode === 'screen') ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(entry.bitmap, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.restore();
  }, [entry, backdrop, blendMode]);

  return (
    <div className="rounded-xl border border-[#232A38] bg-[#12161F] overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-[#1F242E] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#F3F6FC] truncate">{sequence.name}</div>
          <div className="text-[10px] font-mono tabular-nums text-[#7E8799]">
            {sequence.groupName} · {idx + 1}/{count}f
            {entry ? ` · ${entry.width}×${entry.height}` : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={onRemove}
          title="Remove from compare"
          className="p-1 rounded text-[#7E8799] hover:text-rose-400 hover:bg-rose-500/10"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 bg-checkerboard-dark flex items-center justify-center p-2">
        <canvas ref={canvasRef} className="w-full h-full max-h-[300px] object-contain" />
      </div>
    </div>
  );
};

export const MultiCompareModal: React.FC<MultiCompareModalProps> = ({
  isOpen,
  sequences,
  onRemoveSequence,
  onClose,
}) => {
  const [isPlaying, setIsPlaying] = useState(true);
  const [fps, setFps] = useState(24);
  const [globalFrame, setGlobalFrame] = useState(0);
  const [backdrop, setBackdrop] = useState<BackdropMode>('checker');
  const [blendMode, setBlendMode] = useState<PreviewBlendMode>('normal');

  const maxFrames = Math.max(1, ...sequences.map((s) => s.frames.length));

  useEffect(() => {
    if (!isOpen || !isPlaying || sequences.length === 0) return;
    const ms = Math.max(16, Math.round(1000 / Math.max(1, fps)));
    const id = window.setInterval(() => {
      setGlobalFrame((f) => (f + 1) % maxFrames);
    }, ms);
    return () => window.clearInterval(id);
  }, [isOpen, isPlaying, fps, maxFrames, sequences.length]);

  if (!isOpen) return null;

  const gridClass =
    sequences.length <= 1
      ? 'grid-cols-1'
      : sequences.length === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 md:grid-cols-2';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-5xl max-h-[90vh] rounded-xl border border-[#262C38] bg-[#0F1218] shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3 border-b border-[#1F242E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Columns2 className="w-4 h-4 text-[#60A5FA]" />
            <h2 className="text-sm font-semibold text-[#F3F6FC]">
              Synced Multi-FX Compare ({sequences.length})
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Backdrop */}
            <div className="flex items-center gap-1">
              {(['checker', 'black', 'white', 'gray', 'green'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBackdrop(b)}
                  title={`Backdrop: ${b}`}
                  className={`px-2 py-0.5 rounded text-[10px] capitalize border ${
                    backdrop === b
                      ? 'bg-[#252B37] border-[#3B82F6] text-white'
                      : 'bg-[#141821] border-[#232938] text-[#8A94A6]'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>

            {/* Blend Mode */}
            <div className="flex items-center p-0.5 rounded bg-[#141821] border border-[#232938]">
              {(['normal', 'additive', 'screen'] as const).map((bm) => (
                <button
                  key={bm}
                  type="button"
                  onClick={() => setBlendMode(bm)}
                  className={`px-2 py-0.5 rounded text-[10px] capitalize ${
                    blendMode === bm ? 'bg-[#3B82F6] text-white' : 'text-[#8A94A6] hover:text-white'
                  }`}
                >
                  {bm}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-[#7E8799] hover:text-white hover:bg-[#1D222D]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Grid */}
        <div className={`flex-1 min-h-0 overflow-y-auto p-4 grid ${gridClass} gap-3`}>
          {sequences.map((seq) => (
            <CompareTile
              key={seq.id}
              sequence={seq}
              globalFrame={globalFrame}
              backdrop={backdrop}
              blendMode={blendMode}
              onRemove={() => onRemoveSequence(seq.id)}
            />
          ))}
        </div>

        {/* Synced Transport Bar */}
        <div
          onDragStart={(e) => e.preventDefault()}
          className="shrink-0 px-5 py-3 border-t border-[#1F242E] bg-[#12161F] flex items-center justify-between gap-4 select-none"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setGlobalFrame((f) => (f - 1 + maxFrames) % maxFrames);
              }}
              className="w-8 h-8 rounded bg-[#181C26] border border-[#262D3B] flex items-center justify-center text-[#C8D0DF] hover:text-white"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="w-9 h-8 rounded bg-[#3B82F6] hover:bg-[#2563EB] flex items-center justify-center text-white"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setGlobalFrame((f) => (f + 1) % maxFrames);
              }}
              className="w-8 h-8 rounded bg-[#181C26] border border-[#262D3B] flex items-center justify-center text-[#C8D0DF] hover:text-white"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <StudioSlider
            layout="inline"
            value={globalFrame + 1}
            min={1}
            max={Math.max(1, maxFrames)}
            inputWidthClass="w-11"
            suffixLabel={
              <span className="font-mono text-[10px] text-[#7E8799] select-none">
                /{maxFrames}f
              </span>
            }
            ariaLabel="Synced frame"
            onChange={(val) => {
              setIsPlaying(false);
              setGlobalFrame(Math.max(0, Math.min(maxFrames - 1, val - 1)));
            }}
          />

          <div className="flex items-center gap-1 shrink-0">
            {[12, 24, 30, 60].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setFps(val)}
                className={`min-w-[30px] px-2 h-7 rounded text-[11px] font-mono tabular-nums whitespace-nowrap ${
                  fps === val
                    ? 'bg-[#252B37] text-white font-semibold'
                    : 'bg-[#161A22] text-[#8A94A6] hover:text-white'
                }`}
              >
                {val}
              </button>
            ))}
            <span className="text-[11px] font-mono text-[#7E8799] ml-1">fps</span>
          </div>
        </div>
      </div>
    </div>
  );
};
