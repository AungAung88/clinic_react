import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { INVOICE_STATUS_LABEL, statusClass } from './BillingPage';
import type { Invoice, PaymentMethod } from '../types';
import { canEditPatients, fmtMoney, formatDate } from '../util';

const METHODS: PaymentMethod[] = ['cash', 'card', 'insurance'];

export function InvoiceDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const canBill = canEditPatients(user); // admin + receptionist
  const isAdmin = user?.role === 'admin';

  // payment form
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payRef, setPayRef] = useState('');
  const [busy, setBusy] = useState(false);

  // insurance ref edit
  const [editingRef, setEditingRef] = useState(false);
  const [refValue, setRefValue] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await api<{ invoice: Invoice }>(`/api/billing/invoices/${id}`);
      setInvoice(d.invoice);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoice');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const recordPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    setError('');
    try {
      const d = await api<{ invoice: Invoice }>(
        `/api/billing/invoices/${invoice.id}/payments`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount: Number(payAmount),
            method: payMethod,
            reference: payRef,
          }),
        }
      );
      setInvoice(d.invoice);
      setPayAmount('');
      setPayRef('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setBusy(false);
    }
  };

  const saveRef = async (e: FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    setError('');
    try {
      const d = await api<{ invoice: Invoice }>(`/api/billing/invoices/${invoice.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          insurance_claim_ref: refValue,
          version: invoice.version,
        }),
      });
      setInvoice(d.invoice);
      setEditingRef(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const voidInvoice = async () => {
    if (!invoice) return;
    const ok = window.confirm(
      `Void ${invoice.invoice_number}? This cannot be undone.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const d = await api<{ invoice: Invoice }>(
        `/api/billing/invoices/${invoice.id}/void`,
        { method: 'POST' }
      );
      setInvoice(d.invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Void failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="card">
        <div className="table-loading">Loading…</div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <>
        <div className="alert alert-error">{error || 'Invoice not found'}</div>
        <Link className="btn" to="/billing">
          ← Back to billing
        </Link>
      </>
    );
  }

  const outstanding =
    Math.round((Number(invoice.total) - Number(invoice.paid_amount)) * 100) / 100;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{invoice.invoice_number || `Invoice #${invoice.id}`}</h1>
          <p className="muted">
            <Link className="link" to="/billing">
              ← All invoices
            </Link>{' '}
            · {invoice.patient_name}
            {invoice.visit_date && <> · visit {formatDate(invoice.visit_date)}</>}
          </p>
        </div>
        <div className="btn-row">
          <span className={`${statusClass(invoice.status)} badge-lg`}>
            {INVOICE_STATUS_LABEL[invoice.status]}
          </span>
          <a
            className="btn"
            href={`/api/billing/invoices/${invoice.id}/pdf`}
            download
          >
            ⬇ Download PDF
          </a>
          {isAdmin && invoice.status === 'unpaid' && (
            <button className="btn btn-danger-ghost" disabled={busy} onClick={voidInvoice}>
              Void invoice
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* items + totals */}
      <div className="card">
        <h2 className="section-title">Charges</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Category</th>
              <th>Qty</th>
              <th>Unit price</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {(invoice.items ?? []).map((it) => (
              <tr key={it.id}>
                <td>{it.description}</td>
                <td className="muted">{it.category}</td>
                <td>{it.quantity}</td>
                <td>{fmtMoney(it.unit_price)}</td>
                <td>{fmtMoney(it.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="totals">
          <div>
            <dt>Subtotal</dt>
            <dd>{fmtMoney(invoice.subtotal)}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>
              <strong>{fmtMoney(invoice.total)}</strong>
            </dd>
          </div>
          <div>
            <dt>Paid</dt>
            <dd>{fmtMoney(invoice.paid_amount)}</dd>
          </div>
          <div className={outstanding > 0 ? 'balance-due' : 'balance-clear'}>
            <dt>Balance due</dt>
            <dd>
              <strong>{fmtMoney(outstanding)}</strong>
            </dd>
          </div>
        </dl>
      </div>

      {/* insurance claim (FR-4.5) */}
      <div className="card">
        <div className="section-head">
          <h2 className="section-title">Insurance claim</h2>
          {canBill && !editingRef && invoice.status !== 'void' && (
            <button
              className="btn btn-small"
              onClick={() => {
                setRefValue(invoice.insurance_claim_ref || '');
                setEditingRef(true);
              }}
            >
              {invoice.insurance_claim_ref ? 'Edit reference' : 'Add reference'}
            </button>
          )}
        </div>
        {editingRef ? (
          <form className="inline-form" onSubmit={saveRef}>
            <input
              placeholder="e.g. INS-12345"
              value={refValue}
              onChange={(e) => setRefValue(e.target.value)}
              autoFocus
            />
            <button className="btn btn-primary btn-small" disabled={busy}>
              Save
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setEditingRef(false)}
            >
              Cancel
            </button>
          </form>
        ) : (
          <p className={invoice.insurance_claim_ref ? '' : 'muted'}>
            {invoice.insurance_claim_ref || 'No claim reference recorded'}
          </p>
        )}
      </div>

      {/* payments (FR-4.3) */}
      <div className="card">
        <h2 className="section-title">Payments</h2>

        {(invoice.payments ?? []).length === 0 ? (
          <p className="muted">No payments recorded</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Method</th>
                <th>Reference</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {(invoice.payments ?? []).map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paid_at)}</td>
                  <td className="muted">{p.method}</td>
                  <td className="muted">{p.reference || '—'}</td>
                  <td>{fmtMoney(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {canBill && invoice.status !== 'void' && outstanding > 0 && (
          <form className="inline-form pay-form" onSubmit={recordPayment}>
            <input
              type="number"
              min="0.01"
              step="0.01"
              placeholder={`Amount (max ${fmtMoney(outstanding)})`}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              required
            />
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              placeholder="Reference (optional)"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
            <button
              className="btn btn-primary btn-small"
              disabled={busy || !payAmount || Number(payAmount) <= 0}
            >
              Record payment
            </button>
          </form>
        )}

        {invoice.status === 'paid' && (
          <p className="muted">Fully paid — nothing outstanding.</p>
        )}
      </div>

      <div className="form-actions">
        <button className="btn btn-ghost" onClick={() => navigate('/billing')}>
          Back
        </button>
      </div>
    </>
  );
}
