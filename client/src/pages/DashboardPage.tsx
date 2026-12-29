import { useAuth } from '../auth';

const PLACEHOLDERS = [
  { label: "Today's appointments", value: '—', note: 'Arrives in M3 (scheduling)' },
  { label: 'Patients checked in', value: '—', note: 'Arrives in M3 (scheduling)' },
  { label: 'Revenue today', value: '—', note: 'Arrives in M5 (billing)' },
  { label: 'Pending follow-ups', value: '—', note: 'Arrives in M4 (clinical records)' },
];

export function DashboardPage() {
  const { user } = useAuth();

  return (
    <>
      <h1 className="page-title">Welcome back, {user?.full_name.split(' ')[0]}</h1>
      <p className="muted">Here's what's happening at the clinic today.</p>

      <div className="stat-grid">
        {PLACEHOLDERS.map((s) => (
          <div className="card stat-card" key={s.label}>
            <div className="stat-label">{s.label}</div>
            <div className="stat-value">{s.value}</div>
            <div className="stat-note">{s.note}</div>
          </div>
        ))}
      </div>
    </>
  );
}
