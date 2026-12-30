import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { PatientForm } from '../components/PatientForm';
import { VisitSection } from '../components/VisitSection';
import type { FlagType, Patient, PatientFlag } from '../types';
import {
  ageFromDob,
  canEditPatients,
  display,
  formatDate,
  patientName,
} from '../util';

const FLAG_TYPES: FlagType[] = ['allergy', 'vip', 'outstanding_balance', 'other'];

export function PatientDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [patient, setPatient] = useState<Patient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);

  const [showFlagForm, setShowFlagForm] = useState(false);
  const [flagType, setFlagType] = useState<FlagType>('allergy');
  const [flagLabel, setFlagLabel] = useState('');

  const canWrite = canEditPatients(user);

  const load = useCallback(async () => {
    try {
      const d = await api<{ patient: Patient }>(`/api/patients/${id}`);
      setPatient(d.patient);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load patient');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const addFlag = async (e: FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    try {
      await api(`/api/patients/${patient.id}/flags`, {
        method: 'POST',
        body: JSON.stringify({ flag_type: flagType, label: flagLabel }),
      });
      setFlagLabel('');
      setShowFlagForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add flag');
    }
  };

  const removeFlag = async (flag: PatientFlag) => {
    if (!patient) return;
    try {
      await api(`/api/patients/${patient.id}/flags/${flag.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove flag');
    }
  };

  const softDelete = async () => {
    if (!patient) return;
    const ok = window.confirm(
      `Delete the record for ${patientName(patient)}? ` +
        'The record will be hidden but retained.'
    );
    if (!ok) return;
    try {
      await api(`/api/patients/${patient.id}`, { method: 'DELETE' });
      navigate('/patients');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  if (loading) {
    return (
      <div className="card">
        <div className="table-loading">Loading…</div>
      </div>
    );
  }

  if (!patient) {
    return (
      <>
        <div className="alert alert-error">{error || 'Patient not found'}</div>
        <Link className="btn" to="/patients">
          ← Back to patients
        </Link>
      </>
    );
  }

  if (editing) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1 className="page-title">{patientName(patient)}</h1>
            <p className="muted">Editing record</p>
          </div>
        </div>
        <PatientForm
          patient={patient}
          onCancel={() => setEditing(false)}
          onSaved={(p) => {
            setPatient((prev) => ({ ...p, flags: prev?.flags ?? [] }));
            setEditing(false);
          }}
        />
      </>
    );
  }

  const age = ageFromDob(patient.date_of_birth);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{patientName(patient)}</h1>
          <p className="muted">
            <Link className="link" to="/patients">
              ← All patients
            </Link>
          </p>
        </div>
        <div className="btn-row">
          {canWrite && (
            <button className="btn" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          {user?.role === 'admin' && (
            <button className="btn btn-danger-ghost" onClick={softDelete}>
              Delete record
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* Flags (FR-1.4) */}
      <div className="card flags-card">
        <div className="flag-row">
          {patient.flags.length === 0 && (
            <span className="muted">No flags on this record</span>
          )}
          {patient.flags.map((f) => (
            <span key={f.id} className={`badge flag-${f.flag_type} flag-lg`}>
              {f.label}
              {canWrite && (
                <button
                  className="flag-remove"
                  title="Remove flag"
                  onClick={() => removeFlag(f)}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {canWrite && !showFlagForm && (
            <button className="btn btn-small" onClick={() => setShowFlagForm(true)}>
              + Add flag
            </button>
          )}
        </div>

        {showFlagForm && (
          <form className="flag-form" onSubmit={addFlag}>
            <select
              value={flagType}
              onChange={(e) => setFlagType(e.target.value as FlagType)}
            >
              {FLAG_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace('_', ' ')}
                </option>
              ))}
            </select>
            <input
              placeholder="e.g. Penicillin allergy"
              value={flagLabel}
              onChange={(e) => setFlagLabel(e.target.value)}
              required
              autoFocus
            />
            <button className="btn btn-primary btn-small" disabled={!flagLabel.trim()}>
              Add
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setShowFlagForm(false)}
            >
              Cancel
            </button>
          </form>
        )}
      </div>

      {/* Demographics (FR-1.1) */}
      <div className="card">
        <h2 className="section-title">Demographics</h2>
        <dl className="detail-grid">
          <div>
            <dt>Date of birth</dt>
            <dd>
              {formatDate(patient.date_of_birth)}
              {age != null && ` (${age} yrs)`}
            </dd>
          </div>
          <div>
            <dt>Gender</dt>
            <dd>{patient.gender}</dd>
          </div>
          <div><dt>Father's name</dt><dd>{display(patient.father_name)}</dd></div>
          <div><dt>Book number</dt><dd>{display(patient.book_number)}</dd></div>
          <div>
            <dt>Phone</dt>
            <dd>{display(patient.phone)}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{display(patient.email)}</dd>
          </div>
          <div>
            <dt>National ID</dt>
            <dd>{display(patient.national_id)}</dd>
          </div>
          <div>
            <dt>Insurance number</dt>
            <dd>{display(patient.insurance_number)}</dd>
          </div>
          <div>
            <dt>Emergency contact</dt>
            <dd>
              {display(patient.emergency_contact_name)}
              {patient.emergency_contact_phone &&
                ` · ${patient.emergency_contact_phone}`}
            </dd>
          </div>
          <div>
            <dt>Address</dt>
            <dd>{display(patient.address)}</dd>
          </div>
        </dl>
        {patient.notes && (
          <>
            <h3 className="section-title">Notes</h3>
            <p className="notes-box">{patient.notes}</p>
          </>
        )}
      </div>

      {/* Visit timeline (FR-1.3 / FR-3.x) */}
      <VisitSection patientId={patient.id} />
    </>
  );
}
