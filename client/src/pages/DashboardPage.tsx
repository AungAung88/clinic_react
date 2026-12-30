import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { STATUS_META } from '../status';
import type { AppointmentStatus, DashboardSummary } from '../types';
import { fmtMoney, fmtTime } from '../util';

const labelOf = (status: string): string =>
  STATUS_META[status as AppointmentStatus]?.label ?? status;

export function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<DashboardSummary>('/api/reports/dashboard')
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load dashboard')
      )
      .finally(() => setLoading(false));
  }, []);

  const stats = [
    {
      label: "Today's appointments",
      value: data ? String(data.appointments_today) : '—',
      note: data
        ? `${data.appointments_by_status.completed ?? 0} completed`
        : 'Loading…',
    },
    {
      label: 'Patients checked in',
      value: data ? String(data.in_clinic) : '—',
      note: 'Waiting or in consultation',
    },
    ...(user?.role !== 'doctor' ? [{
      label: 'Revenue today',
      value: data ? fmtMoney(data.revenue_today) : '—',
      note: 'Payments recorded today',
    }] : []),
    {
      label: 'Pending follow-ups',
      value: data ? String(data.pending_followups) : '—',
      note: 'Scheduled appointments still ahead',
    },
  ];

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Welcome back, {user?.full_name.split(' ')[0]}
          </h1>
          <p className="muted">Here's what's happening at the clinic today.</p>
        </div>
        <div className="btn-row">
          <Link className="btn btn-small" to="/appointments">
            Appointments
          </Link>
          {user?.role !== 'doctor' && <Link className="btn btn-small" to="/billing">
            Billing
          </Link>}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="card">
          <div className="table-loading">Loading…</div>
        </div>
      ) : (
        <>
          <div className="stat-grid">
            {stats.map((s) => (
              <div className="card stat-card" key={s.label}>
                <div className="stat-label">{s.label}</div>
                <div className="stat-value">{s.value}</div>
                <div className="stat-note">{s.note}</div>
              </div>
            ))}
          </div>

          <div className="dash-cols">
            <div className="card">
              <h2 className="section-title">Today's appointments</h2>
              {(data?.todays_appointments ?? []).length === 0 ? (
                <p className="muted">No appointments scheduled for today.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Patient</th>
                      <th>Doctor</th>
                      <th>Reason</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.todays_appointments ?? []).map((a) => (
                      <tr key={a.id}>
                        <td className="mono">{fmtTime(a.start_time)}</td>
                        <td>
                          <Link className="link" to={`/patients/${a.patient_id}`}>
                            {a.patient_name}
                          </Link>
                        </td>
                        <td className="muted">{a.doctor_name}</td>
                        <td className="muted">
                          {a.reason || '—'}
                          {a.is_walk_in && (
                            <span className="badge badge-other">walk-in</span>
                          )}
                        </td>
                        <td>
                          <span className={`badge st-${a.status}`}>
                            {labelOf(a.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="card">
              <h2 className="section-title">Visits today</h2>
              <div className="dash-number">{data?.visits_today ?? 0}</div>
              <p className="muted">Clinical records written today.</p>
              <h2 className="section-title">Appointment mix</h2>
              <ul className="dash-list">
                {Object.entries(data?.appointments_by_status ?? {}).map(
                  ([status, count]) => (
                    <li key={status}>
                      <span>{labelOf(status)}</span>
                      <strong>{count}</strong>
                    </li>
                  )
                )}
              </ul>
            </div>
          </div>
        </>
      )}
    </>
  );
}
