import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { InvoiceModal } from '../components/InvoiceModal';
import type { Invoice, InvoiceStatus, PriceCategory, PriceItem } from '../types';
import { canEditPatients, fmtMoney, formatDate } from '../util';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  unpaid: 'Unpaid',
  partial: 'Partial',
  paid: 'Paid',
  void: 'Void',
};

export function statusClass(status: InvoiceStatus): string {
  return `badge inv-${status}`;
}

type Tab = 'invoices' | 'prices';

export function BillingPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('invoices');
  const [error, setError] = useState('');

  const canBill = canEditPatients(user); // admin + receptionist
  const isAdmin = user?.role === 'admin';

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Billing</h1>
          <p className="muted">Invoices, payments and the clinic price list</p>
        </div>
        <div className="btn-row">
          <button
            className={`btn btn-small ${tab === 'invoices' ? 'btn-primary' : ''}`}
            onClick={() => setTab('invoices')}
          >
            Invoices
          </button>
          <button
            className={`btn btn-small ${tab === 'prices' ? 'btn-primary' : ''}`}
            onClick={() => setTab('prices')}
          >
            Price list
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {tab === 'invoices' ? (
        <InvoicesTab canBill={canBill} onError={setError} />
      ) : (
        <PriceListTab isAdmin={isAdmin} onError={setError} />
      )}
    </>
  );
}

/* ---------------- invoices tab ---------------- */

interface InvoicesProps {
  canBill: boolean;
  onError: (msg: string) => void;
}

function InvoicesTab({ canBill, onError }: InvoicesProps) {
  const navigate = useNavigate();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = status ? `?status=${status}` : '';
      const d = await api<{ invoices: Invoice[] }>(`/api/billing/invoices${qs}`);
      setInvoices(d.invoices);
      onError('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  }, [status, onError]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <div className="page-header cal-toolbar">
        <div className="toolbar-controls">
          <select
            className="toolbar-select"
            value={status}
            onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')}
          >
            <option value="">All statuses</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
            <option value="void">Void</option>
          </select>
          {canBill && (
            <button className="btn btn-primary btn-small" onClick={() => setShowModal(true)}>
              + New invoice
            </button>
          )}
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="table-loading">Loading…</div>
        ) : invoices.length === 0 ? (
          <div className="table-loading">No invoices yet</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Patient</th>
                <th>Visit</th>
                <th>Total</th>
                <th>Paid</th>
                <th>Balance</th>
                <th>Status</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td>
                    <Link className="link" to={`/billing/${inv.id}`}>
                      {inv.invoice_number || `#${inv.id}`}
                    </Link>
                  </td>
                  <td>{inv.patient_name}</td>
                  <td className="muted">{inv.visit_date ? formatDate(inv.visit_date) : '—'}</td>
                  <td>{fmtMoney(inv.total)}</td>
                  <td>{fmtMoney(inv.paid_amount)}</td>
                  <td>
                    <strong>{fmtMoney(inv.balance)}</strong>
                  </td>
                  <td>
                    <span className={statusClass(inv.status)}>
                      {INVOICE_STATUS_LABEL[inv.status]}
                    </span>
                  </td>
                  <td className="col-actions">
                    <Link className="btn btn-small" to={`/billing/${inv.id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && (
        <InvoiceModal
          onClose={() => setShowModal(false)}
          onSaved={(inv) => {
            setShowModal(false);
            navigate(`/billing/${inv.id}`);
          }}
        />
      )}
    </>
  );
}

/* ---------------- price list tab ---------------- */

interface PricesProps {
  isAdmin: boolean;
  onError: (msg: string) => void;
}

const CATEGORIES: PriceCategory[] = [
  'consultation',
  'procedure',
  'test',
  'medicine',
  'other',
];

function PriceListTab({ isAdmin, onError }: PricesProps) {
  const [items, setItems] = useState<PriceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: '', category: 'other', unit_price: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<{ price_items: PriceItem[] }>('/api/billing/price-list');
      setItems(d.price_items);
      onError('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load price list');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/billing/price-list', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          category: form.category,
          unit_price: Number(form.unit_price) || 0,
        }),
      });
      setForm({ name: '', category: 'other', unit_price: '' });
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to add item');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (item: PriceItem) => {
    try {
      await api(`/api/billing/price-list/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !item.is_active, version: item.version }),
      });
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update item');
    }
  };

  return (
    <>
      <div className="card">
        <h2 className="section-title">Price list (FR-4.2)</h2>
        {loading ? (
          <div className="table-loading">Loading…</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Category</th>
                <th>Unit price</th>
                <th>Status</th>
                {isAdmin && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className={p.is_active ? '' : 'row-muted'}>
                  <td>{p.name}</td>
                  <td className="muted">{p.category}</td>
                  <td>{fmtMoney(p.unit_price)}</td>
                  <td>
                    <span className={`badge ${p.is_active ? 'inv-paid' : 'inv-void'}`}>
                      {p.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  {isAdmin && (
                    <td className="col-actions">
                      <button
                        className="btn btn-small"
                        onClick={() => toggle(p)}
                      >
                        {p.is_active ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {isAdmin && (
        <div className="card">
          <h2 className="section-title">Add price item</h2>
          <form className="inline-form" onSubmit={add}>
            <input
              placeholder="Service name *"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="Price"
              value={form.unit_price}
              onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
            />
            <button className="btn btn-primary btn-small" disabled={busy || !form.name.trim()}>
              Add
            </button>
          </form>
        </div>
      )}
    </>
  );
}
