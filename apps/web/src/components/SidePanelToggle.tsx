/** El botón que pliega o despliega un panel lateral, con el mismo dibujo que el del menú principal. */
export function SidePanelToggle({ collapsed, label, onToggle, className = '' }: { collapsed: boolean; label: string; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      className={`size-7 shrink-0 place-items-center rounded-md border border-line-strong text-ink-mute hover:border-amber hover:text-amber ${className}`}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" />
        <path d="M6 2.5v11" />
        <path d={collapsed ? 'M9.4 6.2l1.8 1.8-1.8 1.8' : 'M11.2 6.2L9.4 8l1.8 1.8'} />
      </svg>
    </button>
  );
}
