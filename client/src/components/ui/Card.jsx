export default function Card({
  children,
  variant = 'elevated',
  className = '',
  as: Component = 'article',
  ...rest
}) {
  return (
    <Component
      data-component-id={`card-${variant}`}
      data-component-type="card"
      data-component-variant={variant}
      className={`bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-sm ${className}`}
      {...rest}
    >
      {children}
    </Component>
  );
}
