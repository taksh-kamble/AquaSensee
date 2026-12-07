import { useId } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatChartAxisTime, formatScheduleOrEventTime } from '../../utils/formatters';

function CustomTooltip({ active, payload, unit }) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0];
  const rawTimestamp = point && point.payload && point.payload.timestamp;
  const val = point && point.value;

  return (
    <div className="px-2.5 py-1.5 rounded bg-light-surface-container-lowest border border-light-outline-variant shadow-sm">
      <p className="font-mono text-mono-sm text-light-on-surface tabular-nums">
        {formatScheduleOrEventTime(rawTimestamp)}
      </p>
      <p className="font-label text-label-md text-light-primary tabular-nums">
        {val !== null && val !== undefined ? `${val}${unit}` : '—'}
      </p>
    </div>
  );
}

function EmptyChartBox({ heightClass = 'h-52', message = 'No telemetry readings in this window.' }) {
  return (
    <div
      className={`w-full ${heightClass} rounded-md bg-light-surface-container-low/50 border border-dashed border-light-outline-variant flex items-center justify-center px-4 text-center`}
    >
      <p className="font-body text-body-sm text-light-on-surface-variant">
        {message}
      </p>
    </div>
  );
}

export function TelemetryAreaChart({
  data = [],
  dataKey,
  unit = '',
  range = '24h',
  stroke = '#159BC4',
  fillOpacity = 0.18,
  yDomain = ['auto', 'auto'],
  heightClass = 'h-52',
  emptyMessage = 'No telemetry readings recorded yet.',
  ariaLabel = 'Telemetry history chart',
  onPointHover,
}) {
  const gradientId = useId().replace(/:/g, '');
  const validData = (data || []).filter(
    (item) =>
      item &&
      item[dataKey] !== null &&
      item[dataKey] !== undefined &&
      Number.isFinite(Number(item[dataKey]))
  );

  if (validData.length === 0) {
    return <EmptyChartBox heightClass={heightClass} message={emptyMessage} />;
  }

  return (
    <div role="img" aria-label={ariaLabel} className={`w-full ${heightClass} min-w-0`}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart
          data={validData}
          margin={{ top: 10, right: 12, bottom: 0, left: -12 }}
          onMouseMove={(state) => {
            if (
              onPointHover &&
              state &&
              state.activePayload &&
              state.activePayload[0]
            ) {
              onPointHover(state.activePayload[0].payload);
            }
          }}
          onMouseLeave={() => {
            if (onPointHover) onPointHover(null);
          }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={fillOpacity} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            stroke="#E2E8F0"
            strokeDasharray="4 4"
            vertical={false}
          />
          <XAxis
            dataKey="timestamp"
            tickFormatter={(val) => formatChartAxisTime(val, range)}
            tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'Inter, sans-serif' }}
            axisLine={{ stroke: '#E2E8F0' }}
            tickLine={false}
            minTickGap={24}
          />
          <YAxis
            domain={yDomain}
            tickFormatter={(val) => `${val}${unit}`}
            tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'Inter, sans-serif' }}
            axisLine={false}
            tickLine={false}
            width={48}
          />
          <Tooltip content={<CustomTooltip unit={unit} />} />
          <Area
            type="monotone"
            dataKey={dataKey}
            stroke={stroke}
            strokeWidth={2.5}
            fill={`url(#${gradientId})`}
            activeDot={{ r: 5, fill: stroke, stroke: '#FFFFFF', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TelemetryLineChart({
  data = [],
  dataKey,
  unit = '',
  range = '24h',
  stroke = '#159BC4',
  yDomain = ['auto', 'auto'],
  heightClass = 'h-36',
  emptyMessage = 'No data in selected range.',
  ariaLabel = 'Environmental analytics chart',
}) {
  const validData = (data || []).filter(
    (item) =>
      item &&
      item[dataKey] !== null &&
      item[dataKey] !== undefined &&
      Number.isFinite(Number(item[dataKey]))
  );

  if (validData.length === 0) {
    return <EmptyChartBox heightClass={heightClass} message={emptyMessage} />;
  }

  return (
    <div role="img" aria-label={ariaLabel} className={`w-full ${heightClass} min-w-0`}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart
          data={validData}
          margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
        >
          <CartesianGrid
            stroke="#E2E8F0"
            strokeDasharray="3 3"
            vertical={false}
          />
          <XAxis
            dataKey="timestamp"
            tickFormatter={(val) => formatChartAxisTime(val, range)}
            tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'Inter, sans-serif' }}
            axisLine={{ stroke: '#E2E8F0' }}
            tickLine={false}
            minTickGap={22}
          />
          <YAxis
            domain={yDomain}
            tickFormatter={(val) => `${val}${unit}`}
            tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'Inter, sans-serif' }}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip content={<CustomTooltip unit={unit} />} />
          <Line
            type="monotone"
            dataKey={dataKey}
            stroke={stroke}
            strokeWidth={2.2}
            dot={false}
            activeDot={{ r: 4, fill: stroke, stroke: '#FFFFFF', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
