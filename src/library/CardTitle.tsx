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
  /** Input height (24 on cards, 26 for tag rows / section headers). */
  height?: number;
  /** Shows the error under the field without pushing the layout (rows with a fixed height). */
  floatingError?: boolean;
  /** Extra style for the read-only text. */
  textStyle?: React.CSSProperties;
  /** Tag name used for the read-only element (h3 for section headers). */
  as?: 'div' | 'h3' | 'span';
}

/** Text that turns into an input on double-click. Enter saves, Esc cancels, blur saves. */
export function CardTitle({ value, editing, onStart, onCommit, onCancel, fontSize = 13, fontWeight = 600, fontFamily, width, height = 24, floatingError = false, textStyle, as: Tag = 'div' }: Props) {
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
      <Tag
        className="lib-title"
        title={`${value} (double-click to rename)`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStart();
        }}
        style={{ margin: 0, fontWeight, fontSize, fontFamily, width, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...textStyle }}
      >
        {value}
      </Tag>
    );
  }
  return (
    <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} style={{ width: width ?? '100%', position: floatingError ? 'relative' : undefined, ...(floatingError ? { flex: width ? 'none' : 1, minWidth: 0 } : null) }}>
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
          height,
          padding: height > 24 ? '0 8px' : '0 6px',
          background: 'var(--d-surface)',
          border: `1px solid ${err ? 'var(--d-red)' : 'var(--d-blue)'}`,
          borderRadius: 6,
          color: 'var(--d-ink)',
          fontFamily: fontFamily ?? 'inherit',
          fontSize,
          fontWeight,
          outline: 'none',
          boxShadow: `0 0 0 3px ${err ? 'color-mix(in srgb, var(--d-red) 18%, transparent)' : 'var(--d-blue50)'}`,
        }}
      />
      {err && (
        <div role="alert" style={floatingError ? { position: 'absolute', left: 0, top: '100%', marginTop: 2, fontSize: 11, color: 'var(--d-red)', whiteSpace: 'nowrap', zIndex: 2, fontFamily: 'inherit', fontWeight: 500 } : { marginTop: 4, fontSize: 11, color: 'var(--d-red)', fontWeight: 400 }}>
          ⚠ {err}
        </div>
      )}
    </div>
  );
}
