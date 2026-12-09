import { useEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

export type GameButtonVariant = 'primary' | 'etched' | 'quiet' | 'danger';

export function GameButton({
  variant = 'etched',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: GameButtonVariant }) {
  return <button {...props} className={`game-button game-button-${variant} ${className}`.trim()} />;
}

export function GamePanel({
  className = '',
  children,
  ...props
}: HTMLAttributes<HTMLElement> & { children: ReactNode }) {
  return (
    <section {...props} className={`game-panel ${className}`.trim()}>
      {children}
    </section>
  );
}

export function GameGlyph({
  title,
  src,
  size = 'medium',
}: {
  title: string;
  src: string;
  size?: 'small' | 'medium' | 'large';
}) {
  return (
    <span className={`game-glyph game-glyph-${size}`} role="img" aria-label={title}>
      <img src={src} alt="" />
    </span>
  );
}

export function GameProgress({
  label,
  value,
  max = 100,
}: {
  label: string;
  value: number;
  max?: number;
}) {
  const bounded = max > 0 ? Math.max(0, Math.min(max, value)) : 0;
  return (
    <div
      className="game-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={bounded}
    >
      <span style={{ width: `${max > 0 ? (bounded / max) * 100 : 0}%` }} />
    </div>
  );
}

export function GameSwitch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="setting-toggle">
      <span>{label}</span>
      <button
        className="game-switch"
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        onClick={onToggle}
      >
        <span />
      </button>
    </div>
  );
}

export function GameDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    closeRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [onClose, open]);
  if (!open) return null;
  return (
    <div
      className="game-dialog-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="game-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <span className="codex-rule" aria-hidden="true">
            ✦
          </span>
          <h2>{title}</h2>
          <button
            ref={closeRef}
            className="quiet-button"
            type="button"
            onClick={onClose}
            aria-label="Fechar diálogo"
          >
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
