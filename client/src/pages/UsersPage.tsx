import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import type { Role, User } from '../types';

const ROLES: Role[] = ['admin', 'receptionist', 'doctor'];

const emptyForm = {
  full_name: '',
  email: '',
  password: '',
  role: 'receptionist' as Role,
  is_active: true,
};

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [resetTarget, setResetTarget] = useState<User | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ users: User[] }>('/api/users');
      setUsers(d.users);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const startCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setNotice('');
    setShowForm(true);
  };

  const startEdit = (u: User) => {
    setEditing(u);
    setForm({
      full_name: u.full_name,
      email: u.email,
      password: '',
      role: u.role,
      is_active: u.is_active,
    });
    setNotice('');
    setShowForm(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      if (editing) {
        await api(`/api/users/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: form.full_name,
            role: form.role,
            is_active: form.is_active,
            version: editing.version,
          }),
        });
        setNotice(`Saved ${form.full_name}`);
      } else {
        await api('/api/users', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setNotice(`Created ${form.full_name}`);
      }
      setShowForm(false);
      setEditing(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) await load();
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const toggleActive = async (u: User) => {
    setError('');
    try {
      await api(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !u.is_active, version: u.version }),
      });
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) await load();
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const doResetPassword = async (password: string) => {
    if (!resetTarget) return;
    setError('');
    try {
      await api(`/api/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setNotice(`Password reset for ${resetTarget.full_name}`);
      setResetTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed');
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="muted">Manage staff accounts and roles</p>
        </div>
        <button className="btn btn-primary" onClick={startCreate}>
          + New user
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {showForm && (
        <form className="card form-card" onSubmit={save}>
          <h2>{editing ? `Edit ${editing.email}` : 'New user'}</h2>
          <div className="form-grid">
            <label className="field">
              <span>Full name</span>
              <input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                required
              />
            </label>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                disabled={!!editing}
                required
              />
            </label>
            {!editing && (
              <label className="field">
                <span>Password</span>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  autoComplete="new-password"
                  required
                  minLength={8}
                />
              </label>
            )}
            <label className="field">
              <span>Role</span>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
                disabled={editing?.id === me?.id}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            {editing && (
              <label className="field field-checkbox">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  disabled={editing.id === me?.id}
                />
                <span>Active account</span>
              </label>
            )}
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setShowForm(false);
                setEditing(null);
              }}
            >
              Cancel
            </button>
            <button className="btn btn-primary">{editing ? 'Save changes' : 'Create user'}</button>
          </div>
        </form>
      )}

      <div className="card">
        {loading ? (
          <div className="table-loading">Loading…</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th className="col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.full_name}
                    {u.id === me?.id && <span className="you-tag">you</span>}
                  </td>
                  <td className="muted">{u.email}</td>
                  <td>
                    <span className={`badge badge-${u.role}`}>{u.role}</span>
                  </td>
                  <td>
                    <span className={`badge ${u.is_active ? 'badge-active' : 'badge-inactive'}`}>
                      {u.is_active ? 'active' : 'disabled'}
                    </span>
                  </td>
                  <td className="col-actions">
                    <button className="btn btn-small" onClick={() => startEdit(u)}>
                      Edit
                    </button>{' '}
                    <button className="btn btn-small" onClick={() => setResetTarget(u)}>
                      Reset password
                    </button>{' '}
                    {u.id !== me?.id && (
                      <button
                        className={`btn btn-small ${u.is_active ? 'btn-danger-ghost' : 'btn-ok-ghost'}`}
                        onClick={() => toggleActive(u)}
                      >
                        {u.is_active ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {resetTarget && (
        <ResetPasswordModal
          user={resetTarget}
          onCancel={() => setResetTarget(null)}
          onSubmit={doResetPassword}
        />
      )}
    </>
  );
}

function ResetPasswordModal({
  user,
  onCancel,
  onSubmit,
}: {
  user: User;
  onCancel: () => void;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Reset password</h2>
        <p className="muted">
          {user.full_name} · {user.email}
        </p>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field">
          <span>New password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
            minLength={8}
            required
          />
        </label>
        <label className="field">
          <span>Confirm password</span>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            minLength={8}
            required
          />
        </label>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Resetting…' : 'Reset password'}
          </button>
        </div>
      </form>
    </div>
  );
}
