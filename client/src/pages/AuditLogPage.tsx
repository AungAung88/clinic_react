import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { AuditEntry, AuditFilters } from '../types';
import { addDays, todayISO } from '../util';

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AuditLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [filters, setFilters] = useState<AuditFilters | null>(null);
  const [from, setFrom] = useState(addDays(todayISO(), -7));
  const [to, setTo] = useState(todayISO());
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (action) params.set('action', action);
      if (userId) params.set('user_id', userId);
      params.set('limit', '300');
      const d = await api<{ entries: AuditEntry[] }>(
        `/api/audit?${params.toString()}`
      );
      setEntries(d.entries);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [from, to, action, userId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api<AuditFilters>('/api/audit/filters')
      .then(setFilters)
      .catch(() => setFilters(null));
  }, []);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit log</h1>
          <p className="muted">
            Critical actions: logins, record edits, deletions, payments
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
        </div>
      </div>

      <div className="card filter-bar">
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">All actions</option>
          {(filters?.actions ?? []).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">All users</option>
          {(filters?.users ?? []).map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name}
            </option>
          ))}
        </select>
        <button className="btn btn-small" onClick={load}>
          Apply
        </button>
        <span className="muted">{entries.length} entries</span>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        {loading ? (
          <div className="table-loading">Loading…</div>
        ) : entries.length === 0 ? (
          <div className="table-loading">No audit entries match</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>User</th>
                <th>Action</th>
                <th>Entity</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <Fragment key={e.id}>
                  <tr className="audit-row">
                    <td className="muted">{formatWhen(e.created_at)}</td>
                    <td>
                      {e.user_name ?? (
                        <span className="muted">system</span>
                      )}
                    </td>
                    <td>
                      <code className="audit-action">{e.action}</code>
                    </td>
                    <td className="muted">
                      {e.entity ?? '—'}
                      {e.entity_id ? ` #${e.entity_id}` : ''}
                    </td>
                    <td className="col-actions">
                      {e.details && Object.keys(e.details).length > 0 && (
                        <button
                          className="btn btn-small"
                          onClick={() =>
                            setExpanded(expanded === e.id ? null : e.id)
                          }
                        >
                          {expanded === e.id ? 'Hide' : 'Details'}
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded === e.id && (
                    <tr>
                      <td colSpan={5}>
                        <pre className="audit-details">
                          {JSON.stringify(e.details, null, 2)}
                        </pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
