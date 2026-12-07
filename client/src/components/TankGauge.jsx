import { Badge, Card } from './ui';

export default function TankGauge({
  subtitle,
  title,
  level,
  badgeLabel,
  badgeTone = 'neutral',
  fillClass = 'bg-aqua-blue/85',
}) {
  const hasLevel = level !== null && level !== undefined && Number.isFinite(Number(level));
  const numericLevel = hasLevel ? Math.min(100, Math.max(0, Number(level))) : 0;

  return (
    <Card className="h-full p-6 flex items-center justify-between gap-5">
      <div className="flex flex-col justify-between h-full gap-4 min-w-0">
        <div>
          <span className="font-label text-label-md text-light-on-surface-variant">
            {subtitle}
          </span>
          <h3 className="font-title text-title-lg text-light-on-surface mt-0.5">
            {title}
          </h3>
          <p
            className={`${
              hasLevel
                ? 'font-display text-display-lg'
                : 'font-headline text-headline-lg'
            } text-light-on-surface tabular-nums mt-2`}
          >
            {hasLevel ? `${numericLevel}%` : 'Unavailable'}
          </p>
        </div>

        <Badge tone={badgeTone} className="self-start">
          {badgeLabel}
        </Badge>
      </div>

      {/* Vertical Tank Gauge */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
          100%
        </span>
        <div
          className="w-16 h-32 rounded-md bg-light-surface-container border border-light-outline-variant overflow-hidden flex flex-col justify-end"
          role="progressbar"
          aria-valuenow={numericLevel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${title} ${hasLevel ? `${numericLevel}%` : 'unavailable'}`}
        >
          <div
            className={`w-full ${fillClass} transition-all duration-surface-enter`}
            style={{ height: `${hasLevel ? numericLevel : 0}%` }}
          />
        </div>
      </div>
    </Card>
  );
}
