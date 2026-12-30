import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Report, ReportSummary, ReportType } from '../types';
import { addDays, fmtMoney, formatDate, todayISO } from '../util';

const REPORTS: { type: ReportType; label: string; blurb: string }[] = [
  {
    type: 'appointments_by_status',
    label: 'Appointments by status',
    blurb: 'How scheduled, completed, cancelled and no-show visits split up.',
  },
  {
    type: 'revenue',
    label: 'Revenue by period',
    blurb: 'Payments collected, by method and by day.',
  },
  {
    type: 'patient_visits',
    label: 'Patient visits',
    blurb: 'Clinical records written per day.',
  },
  {
    type: 'doctor_workload',
    label: 'Doctor workload',
    blurb: 'Appointments, completions and visits per doctor.',
  },
];

export function ReportsPage() {
  const [from, setFrom] = useState(addDays(todayISO(), -30));
  const [to, setTo] = useState(todayISO());
  const [data, setData] = useState<ReportSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<ReportType>('appointments_by_status');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<ReportSummary>(
        `/api/reports/summary?from=${from}&to=${to}`
      );
      setData(d);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run reports');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const exportUrl = (type: ReportType, format: 'csv' | 'pdf') =>
    `/api/reports/export?type=${type}&from=${from}&to=${to}&format=${format}`;

  const report: Report | null = data ? data.reports[active] : null;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="muted">
            Appointments, revenue, visits and workload for a chosen period
          </p>
        </div>
        <div className="btn-row">
          <label className="toolbar-inline">
            <span>From</span>
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="toolbar-inline">
            <span>To</span>
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button className="btn btn-primary btn-small" onClick={load}>
            Run
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="report-layout">
        <nav className="card report-nav">
          {REPORTS.map((r) => (
            <button
              key={r.type}
              className={`report-nav-item ${active === r.type ? 'active' : ''}`}
              onClick={() => setActive(r.type)}
            >
              <strong>{r.label}</strong>
              <span>{r.blurb}</span>
            </button>
          ))}
        </nav>

        <div className="card report-body">
          {loading ? (
            <div className="table-loading">Running report…</div>
          ) : !report ? (
            <div className="table-loading">No data</div>
          ) : (
            <>
              <div className="section-head">
                <div>
                  <h2 className="section-title">{report.title}</h2>
                  <p className="muted">
                    {formatDate(data?.from)} – {formatDate(data?.to)}
                  </p>
                </div>
                <div className="btn-row">
                  <a
                    className="btn btn-small"
                    href={exportUrl(active, 'csv')}
                    download
                  >
                    ⬇ CSV
                  </a>
                  <a
                    className="btn btn-small"
                    href={exportUrl(active, 'pdf')}
                    download
                  >
                    ⬇ PDF
                  </a>
                </div>
              </div>

              <table className="table">
                <thead>
                  <tr>
                    {report.columns.map((c) => (
                      <th key={c.key}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.length === 0 && (
                    <tr>
                      <td className="muted" colSpan={report.columns.length}>
                        No data in this period
                      </td>
                    </tr>
                  )}
                  {report.rows.map((row, i) => (
                    <tr key={i}>
                      {report.columns.map((c) => (
                        <td key={c.key}>
                          {c.key === 'total' && active === 'revenue'
                            ? fmtMoney(row[c.key] as string)
                            : String(row[c.key] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {report.total_row && (
                    <tr className="row-total">
                      {report.columns.map((c) => (
                        <td key={c.key}>
                          {c.key === 'total' && active === 'revenue'
                            ? fmtMoney(
                                report.total_row![c.key] as string
                              )
                            : String(report.total_row![c.key] ?? '')}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>

              {active === 'revenue' && report.extra && (
                <div className="report-extra">
                  <div className="stat-card-inline">
                    <span className="stat-label">Total collected</span>
                    <strong>{fmtMoney(report.extra.total)}</strong>
                  </div>
                  <div className="stat-card-inline">
                    <span className="stat-label">Payments</span>
                    <strong>{report.extra.payments_count ?? 0}</strong>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
