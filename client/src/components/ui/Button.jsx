export default function Button({
  children,
  variant = 'primary',
  size = 'md',
  type = 'button',
  icon,
  loading = false,
  disabled = false,
  className = '',
  ...rest
}) {
  const isDisabled = disabled || loading;

  const base =
    'inline-flex items-center justify-center gap-2 rounded font-label transition-colors duration-state-change focus:outline-none focus-visible:ring-2 focus-visible:ring-aqua-blue/40 cursor-pointer disabled:cursor-not-allowed';

  const variantClasses = {
    primary:
      'bg-light-primary text-light-on-primary hover:bg-aqua-blue shadow-sm disabled:bg-light-surface-container disabled:text-light-on-surface-variant disabled:border disabled:border-light-outline-variant disabled:shadow-none',
    secondary:
      'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low shadow-sm disabled:opacity-60',
    destructive:
      'bg-error text-on-error hover:opacity-90 shadow-sm disabled:opacity-60',
    ghost:
      'text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface disabled:opacity-50',
  };

  const sizeClasses = {
    sm: 'px-3 py-1.5 text-label-md',
    md: 'px-4 py-2.5 text-label-lg',
    lg: 'px-5 py-3 text-label-lg',
    icon: 'w-9 h-9 p-0',
  };

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`${base} ${variantClasses[variant] || variantClasses.primary} ${sizeClasses[size] || sizeClasses.md} ${className}`}
      {...rest}
    >
      {loading ? (
        <span
          className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin"
          aria-hidden="true"
        />
      ) : icon ? (
        <span
          className="material-symbols-outlined text-[18px]"
          aria-hidden="true"
        >
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}
