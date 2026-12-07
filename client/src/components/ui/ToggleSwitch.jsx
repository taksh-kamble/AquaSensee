export default function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}) {
  return (
    <label
      className={`inline-flex items-center ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange && onChange(e.target.checked)}
        aria-label={ariaLabel}
        className="sr-only peer"
      />
      <div className="w-10 h-6 bg-light-outline-variant rounded-full peer peer-focus-visible:ring-2 peer-focus-visible:ring-aqua-blue/40 peer-checked:bg-aqua-blue relative transition-colors duration-state-change after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-light-surface-container-lowest after:rounded-full after:h-5 after:w-5 after:transition-transform after:duration-state-change peer-checked:after:translate-x-4" />
    </label>
  );
}
