import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, apiUpload } from '../api';
import { useAuth } from '../auth';
import { STATUS_META } from '../status';
import type {
  Appointment,
  Prescription,
  Visit,
  Vitals,
} from '../types';
import { fmtTime, formatDate, formatShortDay, todayISO } from '../util';

interface Props {
  patientId: number;
}

type TimelineItem =
  | { kind: 'visit'; date: string; visit: Visit }
  | { kind: 'appointment'; date: string; appointment: Appointment };

interface RxRow {
  drug: string;
  dosage: string;
  frequency: string;
  duration: string;
}

const emptyRx = (): RxRow => ({
  drug: '',
  dosage: '',
  frequency: '',
  duration: '',
});

export function VisitSection({ patientId }: Props) {
  const { user } = useAuth();
  const canClinical = user?.role === 'admin' || user?.role === 'doctor';

  const [visits, setVisits] = useState<Visit[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [details, setDetails] = useState<Record<number, Visit>>({});
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [v, a] = await Promise.all([
        canClinical ? api<{ visits: Visit[] }>(`/api/visits?patient_id=${patientId}`) : Promise.resolve({ visits: [] }),
        api<{ appointments: Appointment[] }>(
          `/api/appointments?from=2000-01-01&to=2100-01-01&patient_id=${patientId}`
        ),
      ]);
      setVisits(v.visits);
      setAppointments(a.appointments);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load visit history');
    }
  }, [patientId, canClinical]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleDetail = async (visit: Visit) => {
    if (expandedId === visit.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(visit.id);
    if (!details[visit.id]) {
      try {
        const d = await api<{ visit: Visit }>(`/api/visits/${visit.id}`);
        setDetails((prev) => ({ ...prev, [visit.id]: d.visit }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load visit');
      }
    }
  };

  const refreshDetail = async (visitId: number) => {
    const d = await api<{ visit: Visit }>(`/api/visits/${visitId}`);
    setDetails((prev) => ({ ...prev, [visitId]: d.visit }));
    await load();
  };

  const items: TimelineItem[] = [
    ...visits.map<TimelineItem>((v) => ({ kind: 'visit', date: v.visit_date, visit: v })),
    ...appointments.map<TimelineItem>((a) => ({
      kind: 'appointment',
      date: a.appointment_date,
      appointment: a,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="card">
      <div className="section-head">
        <h2 className="section-title">Visit history</h2>
        {canClinical && (
          <button className="btn btn-primary btn-small" onClick={() => setShowForm(true)}>
            + New visit
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {items.length === 0 ? (
        <div className="table-loading">No visits or appointments yet</div>
      ) : (
        <div className="timeline">
          {items.map((item) =>
            item.kind === 'appointment' ? (
              <AppointmentEntry key={`a${item.appointment.id}`} appt={item.appointment} />
            ) : (
              <VisitEntry
                key={`v${item.visit.id}`}
                visit={item.visit}
                detail={details[item.visit.id]}
                expanded={expandedId === item.visit.id}
                canClinical={canClinical}
                onToggle={() => toggleDetail(item.visit)}
                onChanged={refreshDetail}
                onError={setError}
              />
            )
          )}
        </div>
      )}

      {showForm && (
        <NewVisitModal
          patientId={patientId}
          onClose={() => setShowForm(false)}
          onSaved={async (id) => {
            setShowForm(false);
            await load();
            setExpandedId(id);
            await refreshDetail(id);
          }}
        />
      )}
    </div>
  );
}

/* ---------------- appointment entry ---------------- */

function AppointmentEntry({ appt }: { appt: Appointment }) {
  const meta = STATUS_META[appt.status];
  return (
    <div className="tl-item tl-appt">
      <div className="tl-dot tl-dot-appt" />
      <div className="tl-body">
        <span className="tl-date">
          {formatShortDay(appt.appointment_date)} · {fmtTime(appt.start_time)}
        </span>
        <span className={`badge st-${appt.status}`}>{meta.label}</span>
        <span className="tl-title">
          Appointment with {appt.doctor_name}
          {appt.is_walk_in ? ' (walk-in)' : ''}
        </span>
        {appt.reason && <span className="muted">{appt.reason}</span>}
      </div>
    </div>
  );
}

/* ---------------- visit entry ---------------- */

interface VisitEntryProps {
  visit: Visit;
  detail?: Visit;
  expanded: boolean;
  canClinical: boolean;
  onToggle: () => void;
  onChanged: (visitId: number) => Promise<void>;
  onError: (msg: string) => void;
}

function VisitEntry({
  visit,
  detail,
  expanded,
  canClinical,
  onToggle,
  onChanged,
  onError,
}: VisitEntryProps) {
  const data = detail ?? visit;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  // inline forms
  const [rxForm, setRxForm] = useState<RxRow | null>(null);
  const [testName, setTestName] = useState('');
  const [resultFor, setResultFor] = useState<number | null>(null);
  const [resultText, setResultText] = useState('');

  // edit-visit form
  const [form, setForm] = useState({
    chief_complaint: data.chief_complaint ?? '',
    symptoms: data.symptoms ?? '',
    diagnosis: data.diagnosis ?? '',
    notes: data.notes ?? '',
    temp_c: data.vitals.temp_c?.toString() ?? '',
    bp: data.vitals.bp?.toString() ?? '',
    pulse: data.vitals.pulse?.toString() ?? '',
  });

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await onChanged(visit.id);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    const vitals: Vitals = { ...data.vitals };
    if (form.temp_c) vitals.temp_c = Number(form.temp_c);
    if (form.bp) vitals.bp = form.bp;
    if (form.pulse) vitals.pulse = Number(form.pulse);
    run(async () => {
      await api(`/api/visits/${visit.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          chief_complaint: form.chief_complaint,
          symptoms: form.symptoms,
          diagnosis: form.diagnosis,
          notes: form.notes,
          vitals,
          version: data.version,
        }),
      });
      setEditing(false);
    });
  };

  const addRx = (e: FormEvent) => {
    e.preventDefault();
    if (!rxForm) return;
    run(async () => {
      await api(`/api/visits/${visit.id}/prescriptions`, {
        method: 'POST',
        body: JSON.stringify(rxForm),
      });
      setRxForm(null);
    });
  };

  const removeRx = (rx: Prescription) =>
    run(() =>
      api(`/api/visits/${visit.id}/prescriptions/${rx.id}`, { method: 'DELETE' })
    );

  const addTest = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await api(`/api/visits/${visit.id}/tests`, {
        method: 'POST',
        body: JSON.stringify({ test_name: testName }),
      });
      setTestName('');
    });
  };

  const submitResult = async (e: FormEvent) => {
    e.preventDefault();
    if (resultFor == null) return;
    const input = (e.target as HTMLFormElement).elements.namedItem(
      'attachment'
    ) as HTMLInputElement | null;
    const fd = new FormData();
    if (resultText) fd.append('result_text', resultText);
    if (input?.files?.[0]) fd.append('attachment', input.files[0]);
    await run(async () => {
      await apiUpload(`/api/visits/${visit.id}/tests/${resultFor}/result`, fd);
      setResultFor(null);
      setResultText('');
    });
  };

  return (
    <div className="tl-item tl-visit">
      <div className="tl-dot tl-dot-visit" />
      <div className="tl-body">
        <button className="tl-toggle" onClick={onToggle}>
          <span className="tl-date">{formatDate(visit.visit_date)}</span>
          <span className="tl-title">
            {visit.chief_complaint || 'Visit'}
            {data.diagnosis ? ` — ${data.diagnosis}` : ''}
          </span>
          <span className="muted">{visit.doctor_name}</span>
          <span className="tl-chevron">{expanded ? '▾' : '▸'}</span>
        </button>

        {expanded && (
          <div className="tl-detail">
            {editing ? (
              <form className="visit-form" onSubmit={saveEdit}>
                <div className="form-grid">
                  <label className="field">
                    <span>Chief complaint</span>
                    <input
                      value={form.chief_complaint}
                      onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Diagnosis</span>
                    <input
                      value={form.diagnosis}
                      onChange={(e) => setForm({ ...form, diagnosis: e.target.value })}
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Symptoms</span>
                  <textarea
                    rows={2}
                    value={form.symptoms}
                    onChange={(e) => setForm({ ...form, symptoms: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Notes</span>
                  <textarea
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </label>
                <div className="form-grid vitals-grid">
                  <label className="field">
                    <span>Temp (°C)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={form.temp_c}
                      onChange={(e) => setForm({ ...form, temp_c: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Blood pressure</span>
                    <input
                      placeholder="120/80"
                      value={form.bp}
                      onChange={(e) => setForm({ ...form, bp: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Pulse</span>
                    <input
                      type="number"
                      value={form.pulse}
                      onChange={(e) => setForm({ ...form, pulse: e.target.value })}
                    />
                  </label>
                </div>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </button>
                  <button className="btn btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save visit'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <dl className="detail-grid">
                  <div>
                    <dt>Symptoms</dt>
                    <dd>{data.symptoms || '—'}</dd>
                  </div>
                  <div>
                    <dt>Diagnosis</dt>
                    <dd>{data.diagnosis || '—'}</dd>
                  </div>
                  <div>
                    <dt>Vitals</dt>
                    <dd>
                      {Object.keys(data.vitals).length === 0
                        ? '—'
                        : Object.entries(data.vitals)
                            .map(([k, v]) => `${k.replace('_', ' ')}: ${v}`)
                            .join(' · ')}
                    </dd>
                  </div>
                  <div>
                    <dt>Notes</dt>
                    <dd>{data.notes || '—'}</dd>
                  </div>
                </dl>

                {/* FR-3.2 prescriptions */}
                <h3 className="sub-title">Prescriptions</h3>
                {!!data.prescriptions?.length && (
                  <a className="btn btn-small" href={`/api/visits/${visit.id}/prescription-slip`} target="_blank" rel="noreferrer">
                    Open printable prescription
                  </a>
                )}
                {data.prescriptions?.length ? (
                  <ul className="rx-list">
                    {data.prescriptions.map((rx) => (
                      <li key={rx.id}>
                        <strong>{rx.drug}</strong> · {rx.dosage} · {rx.frequency} ·{' '}
                        {rx.duration}
                        {rx.instructions && (
                          <span className="muted"> — {rx.instructions}</span>
                        )}
                        {canClinical && (
                          <button
                            className="flag-remove"
                            title="Remove prescription"
                            disabled={busy}
                            onClick={() => removeRx(rx)}
                          >
                            ×
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No prescriptions</p>
                )}

                {canClinical &&
                  (rxForm ? (
                    <form className="inline-form" onSubmit={addRx}>
                      <input
                        placeholder="Drug"
                        value={rxForm.drug}
                        onChange={(e) => setRxForm({ ...rxForm, drug: e.target.value })}
                        required
                        autoFocus
                      />
                      <input
                        placeholder="Dosage (500mg)"
                        value={rxForm.dosage}
                        onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })}
                      />
                      <input
                        placeholder="Frequency (3x daily)"
                        value={rxForm.frequency}
                        onChange={(e) =>
                          setRxForm({ ...rxForm, frequency: e.target.value })
                        }
                      />
                      <input
                        placeholder="Duration (7 days)"
                        value={rxForm.duration}
                        onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })}
                      />
                      <button className="btn btn-primary btn-small" disabled={busy}>
                        Add
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => setRxForm(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <button
                      className="btn btn-small"
                      onClick={() => setRxForm(emptyRx())}
                    >
                      + Prescription
                    </button>
                  ))}

                {/* FR-3.3 test orders */}
                <h3 className="sub-title">Tests</h3>
                {data.test_orders?.length ? (
                  <ul className="test-list">
                    {data.test_orders.map((t) => (
                      <li key={t.id} className="test-row">
                        <div className="test-head">
                          <span className="test-name">{t.test_name}</span>
                          <span
                            className={`badge ${t.status === 'resulted' ? 'st-completed' : 'st-scheduled'}`}
                          >
                            {t.status === 'resulted' ? 'Resulted' : 'Ordered'}
                          </span>
                          {t.resulted_at && (
                            <span className="muted">
                              {formatDate(t.resulted_at.slice(0, 10))}
                            </span>
                          )}
                        </div>
                        {t.result_text && <p className="test-result">{t.result_text}</p>}
                        <div className="test-actions">
                          {t.attachment_path && (
                            <a
                              className="btn btn-small"
                              href={`/api/visits/${visit.id}/tests/${t.id}/attachment`}
                            >
                              ⬇ {t.attachment_name}
                            </a>
                          )}
                          {canClinical && t.status === 'ordered' && (
                            <button
                              className="btn btn-small"
                              onClick={() => {
                                setResultFor(resultFor === t.id ? null : t.id);
                                setResultText('');
                              }}
                            >
                              Record result
                            </button>
                          )}
                        </div>

                        {resultFor === t.id && (
                          <form className="inline-form result-form" onSubmit={submitResult}>
                            <textarea
                              placeholder="Result text…"
                              rows={2}
                              value={resultText}
                              onChange={(e) => setResultText(e.target.value)}
                            />
                            <input type="file" name="attachment" />
                            <div className="btn-row">
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => setResultFor(null)}
                              >
                                Cancel
                              </button>
                              <button className="btn btn-primary btn-small" disabled={busy}>
                                Save result
                              </button>
                            </div>
                          </form>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No tests ordered</p>
                )}

                {canClinical && (
                  <form className="inline-form" onSubmit={addTest}>
                    <input
                      placeholder="Order a test (e.g. CBC, X-ray…)"
                      value={testName}
                      onChange={(e) => setTestName(e.target.value)}
                    />
                    <button className="btn btn-small" disabled={busy || !testName.trim()}>
                      Order test
                    </button>
                  </form>
                )}

                {canClinical && (
                  <div className="form-actions">
                    <button className="btn btn-small" onClick={() => setEditing(true)}>
                      Edit visit
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- new visit modal ---------------- */

interface NewVisitProps {
  patientId: number;
  onClose: () => void;
  onSaved: (visitId: number) => void;
}

function NewVisitModal({ patientId, onClose, onSaved }: NewVisitProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doctors, setDoctors] = useState<{ id: number; full_name: string }[]>([]);
  const [doctorId, setDoctorId] = useState<number | ''>('');
  const [form, setForm] = useState({
    visit_date: todayISO(),
    chief_complaint: '',
    symptoms: '',
    diagnosis: '',
    notes: '',
    temp_c: '',
    bp: '',
    pulse: '',
  });
  const [rxRows, setRxRows] = useState<RxRow[]>([emptyRx()]);
  const [testRows, setTestRows] = useState<string[]>(['']);

  // admins record the visit on behalf of a doctor (FR-3.1)
  useEffect(() => {
    if (!isAdmin) return;
    api<{ doctors: { id: number; full_name: string }[] }>('/api/schedules/doctors')
      .then((d) => {
        setDoctors(d.doctors);
        if (d.doctors.length > 0) setDoctorId(d.doctors[0].id);
      })
      .catch(() => setDoctors([]));
  }, [isAdmin]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const vitals: Vitals = {};
      if (form.temp_c) vitals.temp_c = Number(form.temp_c);
      if (form.bp) vitals.bp = form.bp;
      if (form.pulse) vitals.pulse = Number(form.pulse);

      const d = await api<{ visit: Visit }>('/api/visits', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: patientId,
          ...(isAdmin ? { doctor_id: doctorId } : {}),
          visit_date: form.visit_date,
          chief_complaint: form.chief_complaint,
          symptoms: form.symptoms,
          diagnosis: form.diagnosis,
          notes: form.notes,
          vitals,
          prescriptions: rxRows
            .filter((r) => r.drug.trim())
            .map((r) => ({ ...r, instructions: null })),
          tests: testRows
            .filter((t) => t.trim())
            .map((test_name) => ({ test_name })),
        }),
      });
      onSaved(d.visit.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit}>
          <h2>New visit record</h2>
          {error && <div className="alert alert-error">{error}</div>}

          <div className="form-grid">
            <label className="field">
              <span>Date *</span>
              <input
                type="date"
                value={form.visit_date}
                onChange={(e) => setForm({ ...form, visit_date: e.target.value })}
                required
              />
            </label>
            <label className="field">
              <span>Chief complaint</span>
              <input
                value={form.chief_complaint}
                onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })}
                placeholder="e.g. Sore throat"
              />
            </label>
            {/* admins choose which doctor records the visit */}
            {isAdmin && (
              <label className="field">
                <span>Doctor *</span>
                <select
                  value={doctorId}
                  onChange={(e) => setDoctorId(Number(e.target.value))}
                  required
                >
                  <option value="" disabled>
                    Select doctor…
                  </option>
                  {doctors.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.full_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <label className="field">
            <span>Symptoms</span>
            <textarea
              rows={2}
              value={form.symptoms}
              onChange={(e) => setForm({ ...form, symptoms: e.target.value })}
              placeholder="Onset, duration, severity…"
            />
          </label>

          <label className="field">
            <span>Diagnosis</span>
            <input
              value={form.diagnosis}
              onChange={(e) => setForm({ ...form, diagnosis: e.target.value })}
            />
          </label>

          <div className="form-grid vitals-grid">
            <label className="field">
              <span>Temp (°C)</span>
              <input
                type="number"
                step="0.1"
                value={form.temp_c}
                onChange={(e) => setForm({ ...form, temp_c: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Blood pressure</span>
              <input
                placeholder="120/80"
                value={form.bp}
                onChange={(e) => setForm({ ...form, bp: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Pulse</span>
              <input
                type="number"
                value={form.pulse}
                onChange={(e) => setForm({ ...form, pulse: e.target.value })}
              />
            </label>
          </div>

          <label className="field">
            <span>Notes</span>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>

          <h3 className="sub-title">Prescriptions</h3>
          {rxRows.map((row, i) => (
            <div className="inline-form" key={`rx${i}`}>
              <input
                placeholder="Drug *"
                value={row.drug}
                onChange={(e) => {
                  const next = [...rxRows];
                  next[i] = { ...row, drug: e.target.value };
                  setRxRows(next);
                }}
              />
              <input
                placeholder="Dosage"
                value={row.dosage}
                onChange={(e) => {
                  const next = [...rxRows];
                  next[i] = { ...row, dosage: e.target.value };
                  setRxRows(next);
                }}
              />
              <input
                placeholder="Frequency"
                value={row.frequency}
                onChange={(e) => {
                  const next = [...rxRows];
                  next[i] = { ...row, frequency: e.target.value };
                  setRxRows(next);
                }}
              />
              <input
                placeholder="Duration"
                value={row.duration}
                onChange={(e) => {
                  const next = [...rxRows];
                  next[i] = { ...row, duration: e.target.value };
                  setRxRows(next);
                }}
              />
              {rxRows.length > 1 && (
                <button
                  type="button"
                  className="flag-remove"
                  onClick={() => setRxRows(rxRows.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setRxRows([...rxRows, emptyRx()])}
          >
            + Prescription
          </button>

          <h3 className="sub-title">Tests to order</h3>
          {testRows.map((t, i) => (
            <div className="inline-form" key={`t${i}`}>
              <input
                placeholder="Test name"
                value={t}
                onChange={(e) => {
                  const next = [...testRows];
                  next[i] = e.target.value;
                  setTestRows(next);
                }}
              />
              {testRows.length > 1 && (
                <button
                  type="button"
                  className="flag-remove"
                  onClick={() => setTestRows(testRows.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setTestRows([...testRows, ''])}
          >
            + Test
          </button>

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save visit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
