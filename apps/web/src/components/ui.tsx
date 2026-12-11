'use client';
// Small shared UI pieces. Native <dialog> gives focus trapping and Escape-to-close for free.
import { useEffect, useRef, type ReactNode } from 'react';

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
}) {
  const styles = {
    primary: 'bg-accent text-white hover:bg-accent/90 disabled:bg-accent/50',
    secondary: 'border border-line bg-white text-ink hover:bg-paper disabled:text-muted',
    danger: 'bg-danger text-white hover:bg-danger/90 disabled:bg-danger/50',
    ghost: 'text-muted hover:bg-black/5 hover:text-ink',
  }[variant];
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`}
      {...props}
    />
  );
}

export function Badge({
  tone,
  children,
  title,
}: {
  tone: 'neutral' | 'accent' | 'caution' | 'danger';
  children: ReactNode;
  title?: string;
}) {
  const styles = {
    neutral: 'bg-black/5 text-muted',
    accent: 'bg-accent-soft text-accent',
    caution: 'bg-caution-soft text-caution',
    danger: 'bg-danger/10 text-danger',
  }[tone];
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold tracking-wide ${styles}`}
    >
      {children}
    </span>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="dialog-title"
      className="m-auto w-[min(92vw,460px)] rounded-xl border border-line bg-white p-0 text-ink shadow-xl backdrop:bg-black/30"
    >
      {open && (
        <div className="p-5">
          <h2 id="dialog-title" className="text-base font-semibold">
            {title}
          </h2>
          <div className="mt-3 text-sm text-ink">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted" role="status">
      <span
        className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent/30 border-t-accent"
        aria-hidden
      />
      {label}
    </span>
  );
}
