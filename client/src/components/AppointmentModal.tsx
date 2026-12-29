import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { STATUS_ACTION_LABEL, STATUS_META } from '../status';
import type {
  Appointment,
  AppointmentStatus,
  Conflict,
  Patient,
} from '../types';
import { canEditPatients, fmtTime, formatDayTitle, formatDate, patientName } from '../util';

interface Props {
  appointment?: Appointment | null;
  prefill?: Partial<{
    doctor_id: number;
    appointment_date: string;
    start_time: string;
    is_walk_in: boolean;
  }>;
  onClose: () => void;
  onChanged: () => void;
}

interface FormState {
  patient_id: number | null;
  patient_name: string;
  doctor_id: number | '';
  appointment_date: string;
  start_time: string;
  slot_minutes: number;
  reason: string;
  is_walk_in: boolean;
}

const SLOT_OPTIONS = [10, 15, 20, 30, 40, 60];

export function AppointmentModal({ appointment, prefill, onClose, onChanged }: Props) {
  const { user } = useAuth();
  const canBook = canEditPatients(user);

  const [mode, setMode] = useState<'detail' | 'form'>(
    appointment ? 'detail' : 'form'
  );
  const [error, setError] = useState('');
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const [busy, setBusy] = useState(false);

  const [doctors, setDoctors] = useState<{ id: number; full_name: string }[]>([]);

  // patient picker (create/reschedule only)
  const [patientQuery, setPatientQuery] = useState('');
  const [patientResults, setPatientResults] = useState<Patient[]>([]);
  const [pickedPatient, setPickedPatient] = useState<{ id: number; name: string } | null>(
    appointment
      ? { id: appointment.patient_id, name: appointment.patient_name }
      : null
  );

  const [form, setForm] = useState<FormState>(() => ({
    patient_id: appointment?.patient_id ?? null,
    patient_name: appointment?.patient_name ?? '',
    doctor_id: appointment?.doctor_id ?? prefill?.doctor_id ?? '',
    appointment_date:
      appointment?.appointment_date ?? prefill?.appointment_date ?? '',
    start_time: appointment?.start_time ?? prefill?.start_time ?? '',
    slot_minutes: 20,
    reason: appointment?.reason ?? '',
    is_walk_in: prefill?.is_walk_in ?? false,
  }));

  useEffect(() => {
    api<{ doctors: { id: number; full_name: string }[] }>('/api/schedules/doctors')
      .then((d) => setDoctors(d.doctors))
      .catch(() => setDoctors([]));
  }, []);

  // debounced patient search
  useEffect(() => {
    if (mode !== 'form' || pickedPatient) return;
    const t = setTimeout(() => {
      api<{ patients: Patient[] }>(
        `/api/patients?q=${encodeURIComponent(patientQuery)}`
      )
        .then((d) => setPatientResults(d.patients))
        .catch(() => setPatientResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [patientQuery, mode, pickedPatient]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const startEdit = () => {
    setMode('form');
    setConflicts(null);
    setError('');
  };

  const submit = async (e: FormEvent, force = false) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (appointment) {
        // reschedule / edit
        const body: Record<string, unknown> = {
          appointment_date: form.appointment_date,
          start_time: form.start_time,
          doctor_id: form.doctor_id,
          slot_minutes: form.slot_minutes,
          reason: form.reason,
          version: appointment.version,
        };
        if (force) body.force = true;
        await api(`/api/appointments/${appointment.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        const body: Record<string, unknown> = {
          patient_id: form.patient_id,
          doctor_id: form.doctor_id,
          appointment_date: form.appointment_date,
          start_time: form.start_time,
          slot_minutes: form.slot_minutes,
          reason: form.reason,
          is_walk_in: form.is_walk_in,
        };
        if (force) body.force = true;
        await api('/api/appointments', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      onChanged();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const payload = err.payload as { conflicts?: Conflict[] } | undefined;
        if (payload?.conflicts?.length) {
          setConflicts(payload.conflicts);
          setBusy(false);
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: AppointmentStatus) => {
    if (!appointment) return;
    setError('');
    setBusy(true);
    try {
      await api(`/api/appointments/${appointment.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, version: appointment.version }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const statusMeta = appointment ? STATUS_META[appointment.status] : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal modal-wide" onClick={(e) => e.stopPropagation()}>
        {mode === 'detail' && appointment && statusMeta ? (
          <>
            <h2>{appointment.patient_name}</h2>
            <p className="muted">
              {formatDayTitle(appointment.appointment_date)} ·{' '}
              {fmtTime(appointment.start_time)} – {fmtTime(appointment.end_time)}
            </p>

            <div className="appt-detail-head">
              <span className={`badge st-${appointment.status}`}>
                {statusMeta.label}
              </span>
              {appointment.is_walk_in && <span className="badge badge-other">walk-in</span>}
              <span className="muted">{appointment.doctor_name}</span>
            </div>

            {error && <div className="alert alert-error">{error}</div>}

            <dl className="detail-grid">
              <div>
                <dt>Reason</dt>
                <dd>{appointment.reason || '—'}</dd>
              </div>
              <div>
                <dt>Patient</dt>
                <dd>{appointment.patient_name}</dd>
              </div>
            </dl>

            {statusMeta.next.length > 0 && (
              <div className="status-actions">
                {statusMeta.next.map((next) => (
                  <button
                    key={next}
                    className={`btn ${
                      next === 'cancelled' || next === 'no_show'
                        ? 'btn-danger-ghost'
                        : 'btn-primary'
                    }`}
                    disabled={busy}
                    onClick={() => setStatus(next)}
                  >
                    {STATUS_ACTION_LABEL[next]}
                  </button>
                ))}
              </div>
            )}

            <div className="form-actions">
              <button className="btn btn-ghost" onClick={onClose}>
                Close
              </button>
              {canBook && (
                <button className="btn" onClick={startEdit}>
                  Reschedule / edit
                </button>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={(e) => submit(e)}>
            <h2>{appointment ? 'Reschedule appointment' : 'New appointment'}</h2>
            {appointment && (
              <p className="muted">
                {appointment.patient_name} · current:{' '}
                {formatDate(appointment.appointment_date)}{' '}
                {fmtTime(appointment.start_time)}
              </p>
            )}

            {error && <div className="alert alert-error">{error}</div>}

            {conflicts && (
              <div className="alert alert-warn">
                <strong>Scheduling conflict{conflicts.length > 1 ? 's' : ''}:</strong>
                <ul className="dup-list">
                  {conflicts.map((c, i) => (
                    <li key={i}>{c.message}</li>
                  ))}
                </ul>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setConflicts(null)}
                  >
                    Go back
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={(e) => submit(e, true)}
                  >
                    {appointment ? 'Reschedule anyway' : 'Book anyway'}
                  </button>
                </div>
              </div>
            )}

            {/* patient picker — fixed when rescheduling */}
            <label className="field">
              <span>Patient *</span>
              {appointment || pickedPatient ? (
                <div className="picked-patient">
                  <span>{appointment?.patient_name ?? pickedPatient?.name}</span>
                  {!appointment && (
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => {
                        setPickedPatient(null);
                        setPatientQuery('');
                      }}
                    >
                      Change
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <input
                    value={patientQuery}
                    onChange={(e) => setPatientQuery(e.target.value)}
                    placeholder="Search patients by name or phone…"
                    autoFocus
                    required
                  />
                  {patientResults.length > 0 && (
                    <ul className="picker-results">
                      {patientResults.slice(0, 6).map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setPickedPatient({ id: p.id, name: patientName(p) });
                              set('patient_id', p.id);
                              setPatientResults([]);
                            }}
                          >
                            {patientName(p)}
                            <span className="muted"> · {p.phone || 'no phone'}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </label>

            <div className="form-grid">
              <label className="field">
                <span>Doctor *</span>
                <select
                  value={form.doctor_id}
                  onChange={(e) => set('doctor_id', Number(e.target.value))}
                  required
                >
                  <option value="" disabled>
                    Select doctor…
                  </option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Date *</span>
                <input
                  type="date"
                  value={form.appointment_date}
                  onChange={(e) => set('appointment_date', e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Time *</span>
                <input
                  type="time"
                  value={form.start_time}
                  onChange={(e) => set('start_time', e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Length (min)</span>
                <select
                  value={form.slot_minutes}
                  onChange={(e) => set('slot_minutes', Number(e.target.value))}
                >
                  {SLOT_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m} min
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="field">
              <span>Reason for visit</span>
              <input
                value={form.reason}
                onChange={(e) => set('reason', e.target.value)}
                placeholder="e.g. Follow-up, annual check-up…"
              />
            </label>

            {!appointment && (
              <label className="field field-checkbox">
                <input
                  type="checkbox"
                  checked={form.is_walk_in}
                  onChange={(e) => set('is_walk_in', e.target.checked)}
                />
                <span>Walk-in (no prior appointment)</span>
              </label>
            )}

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => (appointment ? setMode('detail') : onClose())}
              >
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy}>
                {busy
                  ? 'Saving…'
                  : appointment
                    ? 'Reschedule'
                    : form.is_walk_in
                      ? 'Register walk-in'
                      : 'Book appointment'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
