import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

function formatMinuteLabel(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function TrafficChart({ stats }) {
  const data = (stats || []).map((item) => ({
    label: formatMinuteLabel(item.timestamp),
    allowed: item.allowed || 0,
    limited: item.limited || 0,
    shed: item.shed || 0,
    errors: item.errors || 0,
  }));

  return (
    <div style={{ width: '100%', height: 290 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11.5, fill: '#6b7280' }}
            tickLine={false}
            axisLine={{ stroke: '#e5e7eb' }}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 11.5, fill: '#6b7280' }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e6ec',
              borderRadius: '8px',
              boxShadow: '0 6px 20px rgba(15,23,42,0.08)',
              fontSize: '12.5px',
            }}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          <Area
            type="monotone"
            dataKey="allowed"
            name="Allowed (2xx/4xx)"
            stroke="#059669"
            fill="#059669"
            fillOpacity={0.14}
            strokeWidth={2}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="limited"
            name="Rate Limited (429)"
            stroke="#d97706"
            fill="#d97706"
            fillOpacity={0.14}
            strokeWidth={2}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="shed"
            name="Load Shed (503)"
            stroke="#dc2626"
            fill="#dc2626"
            fillOpacity={0.14}
            strokeWidth={2}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="errors"
            name="Errors (5xx)"
            stroke="#475569"
            fill="#475569"
            fillOpacity={0.12}
            strokeWidth={2}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
