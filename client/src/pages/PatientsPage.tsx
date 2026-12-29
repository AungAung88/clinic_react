import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import type { Patient } from '../types';
import { ageFromDob, canEditPatients, formatDate } from '../util';

export function PatientsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced search (FR-1.2)
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const d = await api<{ patients: Patient[] }>(
          `/api/patients?q=${encodeURIComponent(query)}`
        );
        setPatients(d.patients);
        setError('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query]);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Patients</h1>
          <p className="muted">Search and manage patient records</p>
        </div>
        {canEditPatients(user) && (
          <button className="btn btn-primary" onClick={() => navigate('/patients/new')}>
            + New patient
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <input
          className="search-input"
          placeholder="Search by name, phone, or ID…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />

        {loading ? (
          <div className="table-loading">Loading…</div>
        ) : patients.length === 0 ? (
          <div className="table-loading">
            {query ? `No patients match “${query}”` : 'No patients registered yet'}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Date of birth</th>
                <th>Phone</th>
                <th>Flags</th>
                <th className="col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {patients.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link className="link" to={`/patients/${p.id}`}>
                      {p.first_name} {p.last_name}
                    </Link>
                  </td>
                  <td className="muted">
                    {formatDate(p.date_of_birth)}
                    {ageFromDob(p.date_of_birth) != null && (
                      <span className="you-tag">{ageFromDob(p.date_of_birth)} yrs</span>
                    )}
                  </td>
                  <td className="muted">{p.phone || '—'}</td>
                  <td>
                    <div className="flag-row">
                      {p.flags.length === 0 ? (
                        <span className="muted">—</span>
                      ) : (
                        p.flags.map((f) => (
                          <span
                            key={f.id}
                            className={`badge flag-${f.flag_type}`}
                            title={f.label}
                          >
                            {f.label}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="col-actions">
                    <Link className="btn btn-small" to={`/patients/${p.id}`}>
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
