import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Gender, Patient } from '../types';
import { patientName } from '../util';

const GENDERS: Gender[] = ['female', 'male', 'other', 'unspecified'];

interface FormState {
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: Gender;
  phone: string;
  email: string;
  address: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  national_id: string;
  insurance_number: string;
  father_name: string;
  book_number: string;
  notes: string;
}

const emptyForm: FormState = {
  first_name: '',
  last_name: '',
  date_of_birth: '',
  gender: 'unspecified',
  phone: '',
  email: '',
  address: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  national_id: '',
  insurance_number: '',
  father_name: '',
  book_number: '',
  notes: '',
};

function toForm(p?: Patient): FormState {
  if (!p) return emptyForm;
  return {
    first_name: p.first_name,
    last_name: p.last_name,
    date_of_birth: p.date_of_birth,
    gender: p.gender,
    phone: p.phone ?? '',
    email: p.email ?? '',
    address: p.address ?? '',
    emergency_contact_name: p.emergency_contact_name ?? '',
    emergency_contact_phone: p.emergency_contact_phone ?? '',
    national_id: p.national_id ?? '',
    insurance_number: p.insurance_number ?? '',
    father_name: p.father_name ?? '',
    book_number: p.book_number ?? '',
    notes: p.notes ?? '',
  };
}

interface Props {
  patient?: Patient;
  onSaved: (patient: Patient) => void;
  onCancel?: () => void;
}

export function PatientForm({ patient, onSaved, onCancel }: Props) {
  const [form, setForm] = useState<FormState>(() => toForm(patient));
  const [error, setError] = useState('');
  const [duplicates, setDuplicates] = useState<Patient[] | null>(null);
  const [busy, setBusy] = useState(false);

  const isEdit = !!patient;

  const set = (field: keyof FormState) => (value: string) =>
    setForm((f) => ({ ...f, [field]: value }));

  const submit = async (e: FormEvent, force = false) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body: Record<string, unknown> = { ...form };
      if (isEdit) body.version = patient.version;
      if (force) body.force = true;

      const result = await api<{ patient: Patient }>(
        isEdit ? `/api/patients/${patient.id}` : '/api/patients',
        {
          method: isEdit ? 'PATCH' : 'POST',
          body: JSON.stringify(body),
        }
      );
      setDuplicates(null);
      onSaved(result.patient);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const payload = err.payload as { duplicates?: Patient[] } | undefined;
        if (payload?.duplicates?.length) {
          setDuplicates(payload.duplicates);
          setBusy(false);
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card form-card" onSubmit={(e) => submit(e)}>
      <h2>{isEdit ? `Edit ${patientName(patient)}` : 'Register new patient'}</h2>

      {error && <div className="alert alert-error">{error}</div>}

      {duplicates && (
        <div className="alert alert-warn">
          <strong>Possible duplicate{duplicates.length > 1 ? 's' : ''} found.</strong>
          <ul className="dup-list">
            {duplicates.map((d) => (
              <li key={d.id}>
                {patientName(d)} · born {d.date_of_birth}
                {d.phone ? ` · ${d.phone}` : ''}
              </li>
            ))}
          </ul>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setDuplicates(null)}
            >
              Go back
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={(e) => submit(e, true)}
            >
              Register anyway
            </button>
          </div>
        </div>
      )}

      <div className="form-grid">
        <label className="field">
          <span>First name *</span>
          <input
            value={form.first_name}
            onChange={(e) => set('first_name')(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Last name *</span>
          <input
            value={form.last_name}
            onChange={(e) => set('last_name')(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Father's name</span>
          <input value={form.father_name} onChange={(e) => set('father_name')(e.target.value)} />
        </label>
        <label className="field">
          <span>Book number</span>
          <input value={form.book_number} onChange={(e) => set('book_number')(e.target.value)} />
        </label>
        <label className="field">
          <span>Date of birth *</span>
          <input
            type="date"
            value={form.date_of_birth}
            onChange={(e) => set('date_of_birth')(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Gender</span>
          <select
            value={form.gender}
            onChange={(e) => set('gender')(e.target.value as Gender)}
          >
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Phone</span>
          <input
            type="tel"
            value={form.phone}
            onChange={(e) => set('phone')(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            value={form.email}
            onChange={(e) => set('email')(e.target.value)}
          />
        </label>
        <label className="field">
          <span>National ID</span>
          <input
            value={form.national_id}
            onChange={(e) => set('national_id')(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Insurance number</span>
          <input
            value={form.insurance_number}
            onChange={(e) => set('insurance_number')(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Emergency contact name</span>
          <input
            value={form.emergency_contact_name}
            onChange={(e) => set('emergency_contact_name')(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Emergency contact phone</span>
          <input
            type="tel"
            value={form.emergency_contact_phone}
            onChange={(e) => set('emergency_contact_phone')(e.target.value)}
          />
        </label>
      </div>

      <label className="field">
        <span>Address</span>
        <input
          value={form.address}
          onChange={(e) => set('address')(e.target.value)}
        />
      </label>

      <label className="field">
        <span>Notes</span>
        <textarea
          rows={3}
          value={form.notes}
          onChange={(e) => set('notes')(e.target.value)}
        />
      </label>

      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Register patient'}
        </button>
      </div>
    </form>
  );
}
