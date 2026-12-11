/** Tick box in the top-left corner of a library card (multi-select). Shown on hover, or always once ticked/selecting. */
export function CardCheck({ id, checked, onCheck }: { id: string; checked: boolean; onCheck: (id: string, e: React.MouseEvent) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={checked ? 'Unselect' : 'Select'}
      className="lib-check"
      data-on={checked}
      onClick={(e) => {
        e.stopPropagation();
        onCheck(id, e);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        left: 7,
        top: 7,
        zIndex: 2,
        width: 22,
        height: 22,
        padding: 0,
        borderRadius: 6,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        background: checked ? '#F97316' : 'rgba(11,13,17,.72)',
        border: checked ? '1px solid #F97316' : '1.5px solid rgba(255,255,255,.55)',
        boxShadow: '0 1px 4px rgba(0,0,0,.5)',
      }}
    >
      {checked && (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#0B0D11" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m5 12 5 5L20 7" />
        </svg>
      )}
    </button>
  );
}
