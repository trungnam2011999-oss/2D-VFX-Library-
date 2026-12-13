import React, { useEffect, useState } from 'react';

export interface StudioSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  unit?: string;
  label?: React.ReactNode;
  suffixLabel?: React.ReactNode;
  layout?: 'stacked' | 'inline';
  variant?: 'vfx' | 'spine' | 'board';
  disabled?: boolean;
  inputWidthClass?: string;
  compact?: boolean;
  ariaLabel?: string;
  onChange: (nextValue: number) => void;
  onCommit?: (committedValue: number) => void;
}

function clampAndRound(raw: number, min: number, max: number, step: number, decimals: number): number {
  const clamped = Math.min(max, Math.max(min, raw));
  if (decimals > 0) {
    const factor = Math.pow(10, decimals);
    const snapped = step > 0 ? Math.round((clamped - min) / step) * step + min : clamped;
    return Math.min(max, Math.max(min, Math.round(snapped * factor) / factor));
  }
  return Math.round(clamped);
}

function formatDisplay(val: number, decimals: number): string {
  if (decimals > 0) return Number(val.toFixed(decimals)).toFixed(decimals);
  return String(Math.round(val));
}

export const StudioSlider: React.FC<StudioSliderProps> = ({
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  unit = '',
  label,
  suffixLabel,
  layout = 'stacked',
  variant = 'vfx',
  disabled = false,
  inputWidthClass,
  compact = false,
  ariaLabel,
  onChange,
  onCommit,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatDisplay(value, decimals));

  useEffect(() => {
    if (!isEditing) {
      setDraft(formatDisplay(value, decimals));
    }
  }, [value, decimals, isEditing]);

  const stopNativeDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const clearSelection = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    if (typeof window !== 'undefined') {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) {
        sel.removeAllRanges();
      }
    }
  };

  const commitDraft = (rawText: string) => {
    const parsed = Number(rawText.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(formatDisplay(value, decimals));
      return;
    }
    const next = clampAndRound(parsed, min, max, step, decimals);
    setDraft(formatDisplay(next, decimals));
    onChange(next);
    onCommit?.(next);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);
    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      const factor = Math.pow(10, decimals);
      onChange(decimals > 0 ? Math.round(parsed * factor) / factor : Math.round(parsed));
    }
  };

  if (variant === 'board') {
    const pct = max > min ? ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100 : 0;
    return (
      <div draggable={false} onDragStart={stopNativeDrag} className="select-none" style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-94a3b8)', marginBottom: 7 }}>
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
          <span
            onMouseDown={(e) => e.stopPropagation()}
            style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', fontFamily: "'JetBrains Mono', monospace", color: 'var(--c-e2e8f0)', padding: '1px 7px', background: 'var(--c-0b0d11)', border: '1px solid rgba(var(--ov),.1)', borderRadius: 5 }}
          >
            <input
              type="number"
              min={min}
              max={max}
              step={step}
              disabled={disabled}
              aria-label={ariaLabel || (typeof label === 'string' ? label : 'Value')}
              value={isEditing ? draft : formatDisplay(value, decimals)}
              onFocus={(e) => {
                setIsEditing(true);
                setDraft(formatDisplay(value, decimals));
                e.currentTarget.select();
              }}
              onChange={handleInputChange}
              onBlur={() => {
                setIsEditing(false);
                commitDraft(draft);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  commitDraft(draft);
                  setIsEditing(false);
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setDraft(formatDisplay(value, decimals));
                  setIsEditing(false);
                  e.currentTarget.blur();
                }
              }}
              className="no-spinner"
              style={{ width: `${Math.max(1, (isEditing ? draft : formatDisplay(value, decimals)).length)}ch`, padding: 0, background: 'transparent', border: 0, outline: 'none', color: 'inherit', font: 'inherit', textAlign: 'right' }}
            />
            {unit}
          </span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          aria-label={ariaLabel || (typeof label === 'string' ? label : 'Slider')}
          value={Math.min(max, Math.max(min, value))}
          draggable={false}
          onDragStart={stopNativeDrag}
          onPointerDown={clearSelection}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => {
            if (e.key.startsWith('Arrow')) onCommit?.(Number((e.target as HTMLInputElement).value));
          }}
          className="board-range"
          style={{ ['--pct' as string]: `${pct}%`, marginTop: -5, marginBottom: -5 } as React.CSSProperties}
        />
      </div>
    );
  }

  const sliderClass =
    variant === 'spine'
      ? 'studio-slider studio-slider-spine w-full h-5'
      : 'studio-slider w-full h-5';

  const focusBorder =
    variant === 'spine'
      ? 'focus-within:border-[var(--c-f97316)] border-[rgba(var(--ov),0.15)] bg-[var(--c-0d1017)]'
      : 'focus-within:border-[var(--c-3b82f6)] border-[var(--c-272f40)] bg-[var(--c-0b0e14)]';

  const boxWidth = inputWidthClass ?? (compact ? 'w-11' : 'w-14');

  const valueBox = (
    <div
      draggable={false}
      onDragStart={stopNativeDrag}
      onMouseDown={(e) => e.stopPropagation()}
      className={`inline-flex items-center rounded border px-1.5 transition-colors shrink-0 ${focusBorder} ${
        compact ? 'h-5 gap-0.5' : 'h-6 gap-1'
      }`}
    >
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel || (typeof label === 'string' ? label : 'Value')}
        value={isEditing ? draft : formatDisplay(value, decimals)}
        onFocus={(e) => {
          setIsEditing(true);
          setDraft(formatDisplay(value, decimals));
          e.currentTarget.select();
        }}
        onChange={handleInputChange}
        onBlur={() => {
          setIsEditing(false);
          commitDraft(draft);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            commitDraft(draft);
            setIsEditing(false);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(formatDisplay(value, decimals));
            setIsEditing(false);
            e.currentTarget.blur();
          }
        }}
        draggable={false}
        onDragStart={stopNativeDrag}
        className={`${boxWidth} no-spinner bg-transparent text-right font-mono tabular-nums text-[var(--c-e6eaf2)] focus:outline-none select-text ${
          compact ? 'text-[10px]' : 'text-[11px]'
        }`}
      />
      {unit && (
        <span className={`font-mono text-[var(--c-7e8799)] select-none ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
          {unit}
        </span>
      )}
      {suffixLabel}
    </div>
  );

  const rangeEl = (
    <div
      draggable={false}
      onDragStart={stopNativeDrag}
      onPointerDown={clearSelection}
      onMouseDown={clearSelection}
      className={layout === 'inline' ? 'flex-1 min-w-0 flex items-center select-none' : 'w-full flex items-center select-none'}
    >
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel || (typeof label === 'string' ? label : 'Slider')}
        value={Math.min(max, Math.max(min, value))}
        draggable={false}
        onDragStart={stopNativeDrag}
        onPointerDown={clearSelection}
        onMouseDown={clearSelection}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onMouseUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow')) {
            onCommit?.(Number((e.target as HTMLInputElement).value));
          }
        }}
        className={sliderClass}
      />
    </div>
  );

  if (layout === 'inline') {
    return (
      <div
        draggable={false}
        onDragStart={stopNativeDrag}
        className="flex items-center gap-2 flex-1 min-w-0 select-none"
      >
        {label && <span className="text-[11px] text-[var(--c-9ba3b4)] shrink-0">{label}</span>}
        {rangeEl}
        {valueBox}
      </div>
    );
  }

  return (
    <div
      draggable={false}
      onDragStart={stopNativeDrag}
      className="space-y-0.5 select-none"
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className={compact ? 'text-[10px] text-[var(--c-9ba3b4)] truncate' : 'text-[11px] text-[var(--c-9ba3b4)] truncate'}>
          {label}
        </span>
        {valueBox}
      </div>
      {rangeEl}
    </div>
  );
};
