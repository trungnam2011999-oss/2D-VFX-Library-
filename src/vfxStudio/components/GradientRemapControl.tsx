import React, { useEffect, useRef, useState } from 'react';
import { Pipette, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { GradientChannel, GradientMapSettings, GradientStop } from '../types/vfx';
import {
  createGradientStops,
  sampleGradientHexAt,
  sortStops,
  stopsToCssGradient,
  VFX_GRADIENT_PRESETS,
} from '../utils/gradientMap';
import { StudioSlider } from '../../components/StudioSlider';

interface GradientRemapControlProps {
  value: GradientMapSettings;
  onChange: (next: GradientMapSettings) => void;
  eyedropperActive?: boolean;
  onToggleEyedropper?: () => void;
  pickedHexFromCanvas?: { hex: string; nonce: number } | null;
}

const CHANNEL_OPTIONS: { id: GradientChannel; label: string }[] = [
  { id: 'luminance', label: 'Lum' },
  { id: 'alpha', label: 'Alpha' },
  { id: 'r', label: 'R' },
  { id: 'g', label: 'G' },
  { id: 'b', label: 'B' },
];

export const GradientRemapControl: React.FC<GradientRemapControlProps> = ({
  value,
  onChange,
  eyedropperActive = false,
  onToggleEyedropper,
  pickedHexFromCanvas,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const [selectedStopId, setSelectedStopId] = useState<string>(value.stops[0]?.id ?? '');
  const [draggingStopId, setDraggingStopId] = useState<string | null>(null);
  const lastAppliedNonceRef = useRef<number>(0);

  const sortedStops = sortStops(value.stops);
  const activeStop =
    value.stops.find((s) => s.id === selectedStopId) ?? sortedStops[0] ?? null;

  useEffect(() => {
    if (!value.stops.some((s) => s.id === selectedStopId) && value.stops[0]) {
      setSelectedStopId(value.stops[0].id);
    }
  }, [value.stops, selectedStopId]);

  useEffect(() => {
    if (
      pickedHexFromCanvas &&
      pickedHexFromCanvas.nonce !== lastAppliedNonceRef.current &&
      activeStop
    ) {
      lastAppliedNonceRef.current = pickedHexFromCanvas.nonce;
      onChange({
        ...value,
        enabled: true,
        stops: value.stops.map((s) =>
          s.id === activeStop.id ? { ...s, color: pickedHexFromCanvas.hex.toUpperCase() } : s
        ),
      });
    }
  }, [pickedHexFromCanvas, activeStop, value, onChange]);

  useEffect(() => {
    if (!draggingStopId) return;

    const handleMove = (e: MouseEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.max(
        0,
        Math.min(100, Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
      );
      onChange({
        ...value,
        enabled: true,
        stops: value.stops.map((s) => (s.id === draggingStopId ? { ...s, position: pct } : s)),
      });
    };

    const handleUp = () => setDraggingStopId(null);

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [draggingStopId, value, onChange]);

  const handleBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.stopHandle === 'true') return;
    const bar = barRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(
      0,
      Math.min(100, Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
    );
    const sampledColor = sampleGradientHexAt(value.stops, pct);
    const newStop: GradientStop = {
      id: `gs_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      position: pct,
      color: sampledColor,
    };
    onChange({
      ...value,
      enabled: true,
      stops: [...value.stops, newStop],
    });
    setSelectedStopId(newStop.id);
  };

  const handleStopColorChange = (colorHex: string) => {
    if (!activeStop) return;
    onChange({
      ...value,
      enabled: true,
      stops: value.stops.map((s) =>
        s.id === activeStop.id ? { ...s, color: colorHex.toUpperCase() } : s
      ),
    });
  };

  const handleStopPositionChange = (pos: number) => {
    if (!activeStop) return;
    const clamped = Math.max(0, Math.min(100, Math.round(pos)));
    onChange({
      ...value,
      enabled: true,
      stops: value.stops.map((s) =>
        s.id === activeStop.id ? { ...s, position: clamped } : s
      ),
    });
  };

  const handleDeleteActiveStop = () => {
    if (!activeStop || value.stops.length <= 2) return;
    const remaining = value.stops.filter((s) => s.id !== activeStop.id);
    onChange({
      ...value,
      stops: remaining,
    });
    setSelectedStopId(remaining[0]?.id ?? '');
  };

  const handleReverseStops = () => {
    onChange({
      ...value,
      enabled: true,
      stops: value.stops.map((s) => ({ ...s, position: 100 - s.position })),
    });
  };

  const handleApplyPreset = (presetStops: { position: number; color: string }[]) => {
    const fresh = createGradientStops(presetStops);
    onChange({
      ...value,
      enabled: true,
      strength: value.strength === 0 ? 100 : value.strength,
      stops: fresh,
    });
    setSelectedStopId(fresh[0]?.id ?? '');
  };

  const gradientCss = stopsToCssGradient(value.stops);

  return (
    <div className="space-y-2.5 pt-2.5 border-t border-[#1D222C]">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[#C8D0DF]">Gradient Remap</span>
          <button
            type="button"
            onClick={() => onChange({ ...value, enabled: !value.enabled })}
            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
              value.enabled
                ? 'bg-[#3B82F6] text-white'
                : 'bg-[#171B24] border border-[#252B37] text-[#7E8799] hover:text-white'
            }`}
          >
            {value.enabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex items-center gap-1">
          {onToggleEyedropper && (
            <button
              type="button"
              onClick={onToggleEyedropper}
              title="Pick color from preview canvas into active gradient stop"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                eyedropperActive
                  ? 'bg-[#3B82F6] border-[#60A5FA] text-white'
                  : 'bg-[#161A22] border-[#252B37] text-[#9BA3B4] hover:text-white'
              }`}
            >
              <Pipette className="w-3 h-3" />
              Pick
            </button>
          )}
          <button
            type="button"
            onClick={handleReverseStops}
            title="Reverse gradient direction"
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-[#9BA3B4] hover:text-white hover:bg-[#1B202C] transition-colors"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            Invert
          </button>
        </div>
      </div>

      {/* Remap Source Channel Selector */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-[#7E8799]">Map Channel</span>
        <div className="flex items-center p-0.5 rounded bg-[#14171F] border border-[#232834]">
          {CHANNEL_OPTIONS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => onChange({ ...value, enabled: true, channel: ch.id })}
              className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                (value.channel || 'luminance') === ch.id
                  ? 'bg-[#252B37] text-white'
                  : 'text-[#7E8799] hover:text-white'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>
      </div>

      {/* Elemental VFX Presets */}
      <div className="flex flex-wrap gap-1">
        {VFX_GRADIENT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleApplyPreset(preset.stops)}
            title={`Apply ${preset.label} gradient preset`}
            className="group inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#14171F] border border-[#232834] hover:border-[#3B82F6]/70 text-[10px] text-[#AEB6C6] hover:text-white transition-colors"
          >
            <span
              className="w-4 h-2 rounded-[2px] border border-white/15 shrink-0 preserve-true-color"
              style={{ background: stopsToCssGradient(preset.stops) }}
            />
            {preset.label}
          </button>
        ))}
      </div>

      {/* Interactive Gradient Ramp Bar + Draggable Stop Handles */}
      <div className="pt-1 pb-2">
        <div
          ref={barRef}
          draggable={false}
          onDragStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={handleBarClick}
          title="Click anywhere on the ramp to add a color stop; drag handles to reposition"
          className="relative h-6 rounded-md border border-[#2D3444] cursor-crosshair select-none preserve-true-color"
          style={{ background: gradientCss }}
        >
          {sortedStops.map((stop) => {
            const isSelected = activeStop?.id === stop.id;
            return (
              <button
                key={stop.id}
                type="button"
                draggable={false}
                onDragStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                data-stop-handle="true"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges();
                  setSelectedStopId(stop.id);
                  setDraggingStopId(stop.id);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedStopId(stop.id);
                }}
                style={{ left: `${stop.position}%` }}
                title={`Stop ${stop.position}% (${stop.color}) — drag to move`}
                className={`absolute top-full -translate-x-1/2 -mt-1.5 w-3.5 h-3.5 rounded-sm border-2 transition-transform cursor-ew-resize ${
                  isSelected
                    ? 'border-white ring-2 ring-[#3B82F6] scale-110 z-20'
                    : 'border-[#0D0F13] hover:scale-110 z-10'
                }`}
              >
                <span
                  data-stop-handle="true"
                  className="block w-full h-full rounded-[1px]"
                  style={{ backgroundColor: stop.color }}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Stop Editor */}
      {activeStop && (
        <div className="flex items-center gap-2 bg-[#14171F] border border-[#232834] rounded-md px-2 py-1.5">
          <label className="relative w-6 h-6 rounded border border-[#323A4A] overflow-hidden shrink-0 cursor-pointer preserve-true-color">
            <input
              type="color"
              value={activeStop.color}
              onChange={(e) => handleStopColorChange(e.target.value)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            <span
              className="block w-full h-full"
              style={{ backgroundColor: activeStop.color }}
            />
          </label>

          <span className="text-[11px] font-mono text-[#D0D7E3] uppercase w-16 shrink-0">
            {activeStop.color}
          </span>

          <div className="flex items-center gap-1 flex-1 min-w-0">
            <span className="text-[10px] text-[#7E8799]">Pos</span>
            <input
              type="number"
              min={0}
              max={100}
              value={activeStop.position}
              onChange={(e) => handleStopPositionChange(Number(e.target.value))}
              className="w-12 h-6 px-1.5 rounded bg-[#0F1218] border border-[#252B37] text-[11px] font-mono text-[#E6EAF2] focus:outline-none focus:border-[#3B82F6]"
            />
            <span className="text-[10px] text-[#7E8799]">%</span>
          </div>

          <button
            type="button"
            onClick={() => {
              const midPos = Math.min(98, Math.max(2, activeStop.position + 15 > 98 ? activeStop.position - 15 : activeStop.position + 15));
              const newStop: GradientStop = {
                id: `gs_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
                position: midPos,
                color: sampleGradientHexAt(value.stops, midPos),
              };
              onChange({ ...value, enabled: true, stops: [...value.stops, newStop] });
              setSelectedStopId(newStop.id);
            }}
            title="Add new gradient stop"
            className="p-1 rounded text-[#9BA3B4] hover:text-white hover:bg-[#222836]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleDeleteActiveStop}
            disabled={value.stops.length <= 2}
            title="Remove selected stop (min 2 stops)"
            className="p-1 rounded text-[#9BA3B4] hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mix / Strength Slider */}
      <StudioSlider
        label="Remap Strength"
        value={value.strength}
        min={0}
        max={100}
        unit="%"
        onChange={(nextStrength) =>
          onChange({
            ...value,
            enabled: nextStrength > 0 ? true : value.enabled,
            strength: nextStrength,
          })
        }
      />
    </div>
  );
};
