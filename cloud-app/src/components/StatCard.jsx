export default function StatCard({ label, value, subtitle, progressPct, tone = 'default' }) {
  const fillClass = tone === 'bad' ? 'progress-fill bad' : tone === 'warn' ? 'progress-fill warn' : 'progress-fill';

  return (
    <div className="stat-card">
      <div className="stat-label">
        <span>{label}</span>
      </div>
      <div className="stat-value num">{value}</div>
      {subtitle && <div className="stat-sub num">{subtitle}</div>}
      {typeof progressPct === 'number' && (
        <div className="progress-track">
          <div
            className={fillClass}
            style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
          />
        </div>
      )}
    </div>
  );
}
