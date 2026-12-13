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
  /**
   * Inside a section that has its own on/off switch (spec 9): no second title or ON/OFF button,
   * and any change turns the remap on.
   */
  embedded?: boolean;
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
  onChange: onChangeRaw,
  eyedropperActive = false,
  onToggleEyedropper,
  pickedHexFromCanvas,
  embedded = false,
}) => {
  const onChange = embedded ? (next: GradientMapSettings) => onChangeRaw({ ...next, enabled: true }) : onChangeRaw;
  const barRef = useRef<HTMLDivElement>(null);
  const [selectedStopId, setSelectedStopId] = useState<string>(value.stops[0]?.id ?? '');
  const [draggingStopId, setDraggingStopId] = useState<string | null>(null);
  // The stop editor row only shows after the user picks a stop (the board shows the ramp alone).
  const [stopEditorOpen, setStopEditorOpen] = useState(false);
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

  const seg = (on: boolean): React.CSSProperties => ({
    padding: '4px 10px',
    borderRadius: 6,
    border: 0,
    background: on ? 'rgba(var(--acc),.2)' : 'transparent',
    color: on ? 'var(--c-fed7aa)' : 'var(--c-94a3b8)',
    fontSize: 12,
    fontWeight: on ? 700 : 600,
  });
  const chipBtn = (on = false): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '4px 9px',
    borderRadius: 7,
    background: on ? 'rgba(var(--acc),.2)' : 'var(--c-171b24)',
    border: `1px solid ${on ? 'var(--c-f97316)' : 'rgba(var(--ov),.12)'}`,
    color: on ? 'var(--c-fed7aa)' : 'var(--c-f1f5f9)',
    fontSize: 12,
    fontWeight: 600,
  });

  return (
    <div style={{ borderTop: embedded ? 0 : '1px solid rgba(var(--ov),.08)', paddingTop: embedded ? 0 : 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Header Row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {embedded ? <span style={{ fontSize: 12, color: 'var(--d-ink2, var(--c-94a3b8))' }}>Colours by brightness, edit the stops below</span> : (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13 }}>
          Gradient Remap
          <button
            type="button"
            onClick={() => onChange({ ...value, enabled: !value.enabled })}
            title={value.enabled ? 'Turn gradient remap off' : 'Turn gradient remap on'}
            className="lib-btn"
            style={
              value.enabled
                ? { padding: '2px 8px', borderRadius: 6, background: 'rgba(74,222,128,.15)', border: '1px solid rgba(74,222,128,.4)', color: 'var(--c-86efac)', fontSize: 11, fontWeight: 700 }
                : { padding: '2px 8px', borderRadius: 6, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', color: 'var(--c-94a3b8)', fontSize: 11, fontWeight: 700 }
            }
          >
            {value.enabled ? 'ON' : 'OFF'}
          </button>
        </span>
        )}
        <span style={{ display: 'flex', gap: 6 }}>
          {onToggleEyedropper && (
            <button
              type="button"
              onClick={onToggleEyedropper}
              title="Pick color from preview canvas into active gradient stop"
              className="lib-btn"
              style={chipBtn(eyedropperActive)}
            >
              <Pipette className="w-[13px] h-[13px]" />
              Pick
            </button>
          )}
          <button type="button" onClick={handleReverseStops} title="Reverse gradient direction" className="lib-btn" style={chipBtn()}>
            Invert
          </button>
        </span>
      </div>

      {/* Remap Source Channel Selector */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 12, color: 'var(--c-94a3b8)' }}>Map Channel</span>
        <div style={{ display: 'flex', padding: 3, background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.1)', borderRadius: 8 }}>
          {CHANNEL_OPTIONS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => onChange({ ...value, enabled: true, channel: ch.id })}
              style={seg((value.channel || 'luminance') === ch.id)}
            >
              {ch.label}
            </button>
          ))}
        </div>
      </div>

      {/* Elemental VFX Presets */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {VFX_GRADIENT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleApplyPreset(preset.stops)}
            title={`Apply ${preset.label} gradient preset`}
            className="lib-btn"
            style={{ display: 'flex', alignItems: 'center', gap: 6, height: 26, padding: '0 9px', borderRadius: 7, background: 'var(--c-171b24)', border: '1px solid rgba(var(--ov),.12)', fontSize: 12, fontWeight: 600, color: 'var(--c-e2e8f0)' }}
          >
            <span className="preserve-true-color" style={{ width: 22, height: 9, borderRadius: 3, background: stopsToCssGradient(preset.stops) }} />
            {preset.label}
          </button>
        ))}
      </div>

      {/* Interactive Gradient Ramp Bar + Draggable Stop Handles */}
      <div
        ref={barRef}
        draggable={false}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={handleBarClick}
        title="Click anywhere on the ramp to add a color stop; drag handles to reposition"
        className="preserve-true-color"
        style={{ position: 'relative', height: 18, borderRadius: 6, background: gradientCss, border: '1px solid rgba(var(--ov),.2)', cursor: 'crosshair', userSelect: 'none' }}
      >
        {sortedStops.map((stop) => {
          const isSelected = stopEditorOpen && activeStop?.id === stop.id;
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
                setStopEditorOpen(true);
                setDraggingStopId(stop.id);
              }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedStopId(stop.id);
                setStopEditorOpen(true);
              }}
              title={`Stop ${stop.position}% (${stop.color}) — drag to move`}
              style={{ position: 'absolute', left: `calc(${stop.position}% - ${stop.position / 10}px)`, top: -3, width: 10, height: 22, padding: 0, borderRadius: 3, background: stop.color, border: '2px solid #fff', boxShadow: isSelected ? '0 0 0 2px var(--c-f97316)' : 'none', cursor: 'ew-resize', zIndex: isSelected ? 2 : 1 }}
            />
          );
        })}
      </div>

      {/* Active Stop Editor */}
      {activeStop && stopEditorOpen && (
        <div className="flex items-center gap-2 bg-[var(--c-14171f)] border border-[var(--c-232834)] rounded-md px-2 py-1.5">
          <label className="relative w-6 h-6 rounded border border-[var(--c-323a4a)] overflow-hidden shrink-0 cursor-pointer preserve-true-color">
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

          <span className="text-[11px] font-mono text-[var(--c-d0d7e3)] uppercase w-16 shrink-0">
            {activeStop.color}
          </span>

          <div className="flex items-center gap-1 flex-1 min-w-0">
            <span className="text-[10px] text-[var(--c-7e8799)]">Pos</span>
            <input
              type="number"
              min={0}
              max={100}
              value={activeStop.position}
              onChange={(e) => handleStopPositionChange(Number(e.target.value))}
              className="w-12 h-6 px-1.5 rounded bg-[var(--c-0f1218)] border border-[var(--c-252b37)] text-[11px] font-mono text-[var(--c-e6eaf2)] focus:outline-none focus:border-[var(--c-f97316)]"
            />
            <span className="text-[10px] text-[var(--c-7e8799)]">%</span>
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
            className="p-1 rounded text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-222836)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleDeleteActiveStop}
            disabled={value.stops.length <= 2}
            title="Remove selected stop (min 2 stops)"
            className="p-1 rounded text-[var(--c-9ba3b4)] hover:text-[var(--c-fb7185)] hover:bg-[var(--c-f43f5e)]/10 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mix / Strength Slider */}
      <StudioSlider
        variant="board"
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
