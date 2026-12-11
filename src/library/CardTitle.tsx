import { useEffect, useRef, useState } from 'react';

interface Props {
  value: string;
  editing: boolean;
  onStart: () => void;
  /** Returns an error message to keep the field open, or null when saved. */
  onCommit: (name: string) => string | null;
  onCancel: () => void;
  fontSize?: number;
  fontWeight?: number;
  fontFamily?: string;
  width?: number | string;
}

/** Text that turns into an input on double-click. Enter saves, Esc cancels, blur saves. */
export function CardTitle({ value, editing, onStart, onCommit, onCancel, fontSize = 13, fontWeight = 600, fontFamily, width }: Props) {
  const [draft, setDraft] = useState(value);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (editing) {
      setDraft(value);
      setErr(null);
      done.current = false;
      requestAnimationFrame(() => {
        ref.current?.focus();
        ref.current?.select();
      });
    }
  }, [editing, value]);

  const commit = () => {
    if (done.current) return;
    const e = onCommit(draft);
    if (e) setErr(e);
    else done.current = true;
  };

  if (!editing) {
    return (
      <div
        className="lib-title"
        title={`${value} (double-click to rename)`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStart();
        }}
        style={{ fontWeight, fontSize, fontFamily, width, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
      >
        {value}
      </div>
    );
  }
  return (
    <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} style={{ width: width ?? '100%' }}>
      <input
        ref={ref}
        value={draft}
        aria-label="Rename"
        onChange={(e) => {
          setDraft(e.target.value);
          setErr(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            done.current = true;
            onCancel();
          }
        }}
        onBlur={() => {
          if (!err) commit();
          else {
            done.current = true;
            onCancel();
          }
        }}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          height: 24,
          padding: '0 6px',
          background: '#0B0D11',
          border: `1px solid ${err ? '#EF4444' : '#F97316'}`,
          borderRadius: 6,
          color: '#F1F5F9',
          fontFamily: fontFamily ?? 'inherit',
          fontSize,
          fontWeight,
          boxShadow: `0 0 0 3px ${err ? 'rgba(239,68,68,.22)' : 'rgba(249,115,22,.22)'}`,
        }}
      />
      {err && <div style={{ marginTop: 3, fontSize: 11, color: '#FCA5A5' }}>{err}</div>}
    </div>
  );
}
