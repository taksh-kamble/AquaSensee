import { useEffect, useId } from 'react';

export default function Modal({
  open,
  onClose,
  title,
  subtitle,
  variant = 'standard',
  icon,
  iconTone = 'warning',
  children,
  footer,
  maxWidthClass = 'max-w-md',
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isAlert = variant === 'alert';
  const iconToneMap = {
    warning: 'bg-warning-container text-on-warning-container',
    error: 'bg-error-container text-on-error-container',
    aqua: 'bg-aqua-soft text-light-primary',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-light-on-surface/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div
        role={isAlert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        data-component-id={`modal-${variant}`}
        data-component-type="modal"
        data-component-variant={variant}
        className={`w-full ${maxWidthClass} rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-xl transition-all duration-surface-enter`}
      >
        <header
          className={`flex items-start justify-between gap-4 px-6 pt-6 ${
            isAlert ? 'pb-3' : 'pb-4 border-b border-light-outline-variant'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            {icon ? (
              <span
                className={`inline-flex items-center justify-center w-10 h-10 rounded-full shrink-0 ${
                  iconToneMap[iconTone] || iconToneMap.aqua
                }`}
              >
                <span
                  className="material-symbols-outlined text-[22px]"
                  aria-hidden="true"
                >
                  {icon}
                </span>
              </span>
            ) : null}
            <div className="min-w-0">
              <h2
                id={titleId}
                className="font-title text-title-lg text-light-on-surface"
              >
                {title}
              </h2>
              {subtitle ? (
                <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="inline-flex items-center justify-center w-8 h-8 rounded text-light-outline hover:bg-light-surface-container-low shrink-0"
            >
              <span
                className="material-symbols-outlined text-[20px]"
                aria-hidden="true"
              >
                close
              </span>
            </button>
          ) : null}
        </header>

        <div className={isAlert ? 'px-6 pb-5' : 'px-6 py-5'}>{children}</div>

        {footer ? (
          <footer className="flex items-center justify-end gap-3 px-6 py-4 bg-light-surface-container-low rounded-b-lg border-t border-light-outline-variant">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
