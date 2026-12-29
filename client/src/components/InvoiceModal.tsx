import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Invoice, Patient, PriceCategory, PriceItem, Visit } from '../types';
import { fmtMoney, patientName } from '../util';

interface Props {
  onClose: () => void;
  onSaved: (invoice: Invoice) => void;
}

interface ItemRow {
  description: string;
  category: PriceCategory;
  quantity: number;
  unit_price: number;
}

const CATEGORIES: PriceCategory[] = [
  'consultation',
  'procedure',
  'test',
  'medicine',
  'other',
];

const emptyRow = (): ItemRow => ({
  description: '',
  category: 'other',
  quantity: 1,
  unit_price: 0,
});

export function InvoiceModal({ onClose, onSaved }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [prices, setPrices] = useState<PriceItem[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);

  const [patientQuery, setPatientQuery] = useState('');
  const [patientResults, setPatientResults] = useState<Patient[]>([]);
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  const [visitId, setVisitId] = useState<number | ''>('');

  const [items, setItems] = useState<ItemRow[]>([emptyRow()]);
  const [insuranceRef, setInsuranceRef] = useState('');

  useEffect(() => {
    api<{ price_items: PriceItem[] }>('/api/billing/price-list')
      .then((d) => setPrices(d.price_items))
      .catch(() => setPrices([]));
  }, []);

  // debounced patient search
  useEffect(() => {
    if (picked) return;
    const t = setTimeout(() => {
      api<{ patients: Patient[] }>(
        `/api/patients?q=${encodeURIComponent(patientQuery)}`
      )
        .then((d) => setPatientResults(d.patients))
        .catch(() => setPatientResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [patientQuery, picked]);

  // visits of the chosen patient (for FR-4.1 generate-from-visit)
  useEffect(() => {
    if (!picked) return;
    api<{ visits: Visit[] }>(`/api/visits?patient_id=${picked.id}`)
      .then((d) => setVisits(d.visits))
      .catch(() => setVisits([]));
    setVisitId('');
  }, [picked]);

  const loadFromVisit = async () => {
    if (!visitId) return;
    setError('');
    try {
      const d = await api<{ items: ItemRow[] }>(
        `/api/billing/suggest?visit_id=${visitId}`
      );
      if (d.items.length === 0) {
        setError('No suggested items for this visit');
        return;
      }
      setItems(d.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load visit items');
    }
  };

  const setRow = (i: number, patch: Partial<ItemRow>) =>
    setItems((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const total = items.reduce((s, r) => s + r.quantity * r.unit_price, 0);

  const applyPrice = (i: number, name: string) => {
    const match = prices.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (match) {
      setRow(i, { description: name, unit_price: Number(match.unit_price), category: match.category });
    } else {
      setRow(i, { description: name });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return;
    setBusy(true);
    setError('');
    try {
      const d = await api<{ invoice: Invoice }>('/api/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: picked.id,
          visit_id: visitId || null,
          insurance_claim_ref: insuranceRef,
          items: items.filter((r) => r.description.trim()),
        }),
      });
      onSaved(d.invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit}>
          <h2>New invoice</h2>
          {error && <div className="alert alert-error">{error}</div>}

          <label className="field">
            <span>Patient *</span>
            {picked ? (
              <div className="picked-patient">
                <span>{picked.name}</span>
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    setPicked(null);
                    setPatientQuery('');
                  }}
                >
                  Change
                </button>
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
                            setPicked({ id: p.id, name: patientName(p) });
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

          {picked && visits.length > 0 && (
            <div className="inline-form">
              <select
                value={visitId}
                onChange={(e) => setVisitId(e.target.value ? Number(e.target.value) : '')}
              >
                <option value="">No linked visit</option>
                {visits.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.visit_date} — {v.chief_complaint || 'Visit'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-small"
                onClick={loadFromVisit}
                disabled={!visitId}
              >
                Load items from visit
              </button>
            </div>
          )}

          <h3 className="sub-title">Charges</h3>
          {items.map((row, i) => (
            <div className="inv-row" key={i}>
              <input
                className="inv-desc"
                list="price-suggestions"
                placeholder="Description *"
                value={row.description}
                onChange={(e) => applyPrice(i, e.target.value)}
                required
              />
              <select
                value={row.category}
                onChange={(e) => setRow(i, { category: e.target.value as PriceCategory })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                className="inv-qty"
                type="number"
                min={1}
                value={row.quantity}
                onChange={(e) => setRow(i, { quantity: Number(e.target.value) })}
              />
              <input
                className="inv-price"
                type="number"
                min={0}
                step="0.01"
                value={row.unit_price}
                onChange={(e) => setRow(i, { unit_price: Number(e.target.value) })}
              />
              <span className="inv-amount">{fmtMoney(row.quantity * row.unit_price)}</span>
              <button
                type="button"
                className="flag-remove"
                title="Remove line"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
                disabled={items.length === 1}
              >
                ×
              </button>
            </div>
          ))}
          <datalist id="price-suggestions">
            {prices.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setItems([...items, emptyRow()])}
            >
              + Line item
            </button>
          </div>

          <div className="inv-total-row">
            <span className="muted">Total</span>
            <strong>{fmtMoney(total)}</strong>
          </div>

          <label className="field">
            <span>Insurance claim reference</span>
            <input
              value={insuranceRef}
              onChange={(e) => setInsuranceRef(e.target.value)}
              placeholder="e.g. INS-12345"
            />
          </label>

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy || !picked}>
              {busy ? 'Creating…' : 'Create invoice'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
