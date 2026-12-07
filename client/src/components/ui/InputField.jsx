import { useId } from 'react';

export default function InputField({
  label,
  id,
  icon,
  error,
  helperText,
  labelAction,
  className = '',
  inputClassName = '',
  readOnly = false,
  ...rest
}) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-helper`;

  const baseInputClasses = readOnly
    ? 'w-full px-3.5 py-2.5 rounded bg-light-surface-container-low border border-light-outline-variant font-mono text-mono-sm text-light-on-surface-variant'
    : `w-full ${icon ? 'pl-10 pr-3.5' : 'px-3.5'} py-2.5 rounded bg-light-surface border ${
        error
          ? 'border-error focus:border-error focus:ring-error/20'
          : 'border-light-outline-variant focus:border-aqua-blue focus:ring-aqua-blue/20'
      } text-body-md text-light-on-surface placeholder:text-light-outline focus:outline-none focus:ring-2`;

  return (
    <div
      data-component-id={icon ? 'input-field-icon' : 'input-field-text'}
      data-component-type="input-field"
      data-component-variant={icon ? 'with-icon' : 'text'}
      className={`flex flex-col gap-1.5 ${className}`}
    >
      {(label || labelAction) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label
              htmlFor={inputId}
              className="font-label text-label-md text-light-on-surface"
            >
              {label}
            </label>
          ) : (
            <span />
          )}
          {labelAction}
        </div>
      )}

      <div className="relative flex items-center">
        {icon ? (
          <span
            aria-hidden="true"
            className="material-symbols-outlined text-[18px] text-light-outline absolute left-3.5 pointer-events-none"
          >
            {icon}
          </span>
        ) : null}
        <input
          id={inputId}
          readOnly={readOnly}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={
            error ? errorId : helperText ? helperId : undefined
          }
          className={`${baseInputClasses} ${inputClassName}`}
          {...rest}
        />
      </div>

      {error ? (
        <span
          id={errorId}
          role="alert"
          className="font-body text-body-sm text-error"
        >
          {error}
        </span>
      ) : helperText ? (
        <span
          id={helperId}
          className="font-body text-body-sm text-light-on-surface-variant"
        >
          {helperText}
        </span>
      ) : null}
    </div>
  );
}
