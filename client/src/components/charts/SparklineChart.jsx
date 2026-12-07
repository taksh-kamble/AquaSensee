import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts';

export default function SparklineChart({
  data = [],
  dataKey,
  stroke = '#159BC4',
  ariaLabel = 'Sensor mini trend',
}) {
  const validPoints = (data || []).filter(
    (item) =>
      item &&
      item[dataKey] !== null &&
      item[dataKey] !== undefined &&
      Number.isFinite(Number(item[dataKey]))
  );

  if (validPoints.length < 2) {
    return (
      <div
        role="img"
        aria-label={ariaLabel}
        className="w-full h-11 flex items-center justify-center rounded bg-light-surface-container-low/60 border border-dashed border-light-outline-variant"
      >
        <span className="font-mono text-mono-sm text-light-outline">
          {validPoints.length === 1 ? 'Single reading recorded' : 'No trend data'}
        </span>
      </div>
    );
  }

  return (
    <div role="img" aria-label={ariaLabel} className="w-full h-11 min-w-0">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart
          data={validPoints}
          margin={{ top: 4, right: 4, bottom: 4, left: 4 }}
        >
          <YAxis domain={['auto', 'auto']} hide />
          <Line
            type="monotone"
            dataKey={dataKey}
            stroke={stroke}
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
