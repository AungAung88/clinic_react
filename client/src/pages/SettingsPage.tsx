import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { ClinicSettings } from '../types';
import { DoctorScheduleSettings } from '../components/DoctorScheduleSettings';

export function SettingsPage() {
  const [settings, setSettings] = useState<ClinicSettings | null>(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    working_hours: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => {
    api<{ settings: ClinicSettings }>('/api/settings')
      .then((d) => {
        setSettings(d.settings);
        setForm({
          name: d.settings.name ?? '',
          phone: d.settings.phone ?? '',
          email: d.settings.email ?? '',
          address: d.settings.address ?? '',
          working_hours: d.settings.working_hours ?? '',
        });
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load settings')
      );
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const d = await api<{ settings: ClinicSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setSettings(d.settings);
      setSaved('Settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  if (!settings && !error) {
    return (
      <div className="card">
        <div className="table-loading">Loading…</div>
      </div>
    );
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinic settings</h1>
          <p className="muted">
            Name, contact details and working hours used across the app
            {settings?.updated_at && (
              <>
                {' '}
                · last updated{' '}
                {new Date(settings.updated_at).toLocaleString()}
              </>
            )}
          </p>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {saved && <div className="alert alert-success">{saved}</div>}

      <div className="card settings-card">
        <form onSubmit={submit} className="settings-form">
          <label className="field">
            <span>Clinic name *</span>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </label>
          <label className="field">
            <span>Phone</span>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="555-0100"
            />
          </label>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="front@clinic.local"
            />
          </label>
          <label className="field">
            <span>Address</span>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="12 Harbor Road"
            />
          </label>
          <label className="field">
            <span>Working hours</span>
            <input
              value={form.working_hours}
              onChange={(e) =>
                setForm({ ...form, working_hours: e.target.value })
              }
              placeholder="Mon–Fri 09:00–17:00"
            />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </form>
      </div>
      <DoctorScheduleSettings />
    </>
  );
}
