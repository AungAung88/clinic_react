import { query } from '../db/pool.js';

// Keep free text, names, clinical content and contact details out of audit records.
const allowed = new Set(['version', 'role', 'is_active', 'attempts', 'patient_id',
  'user_id', 'test_id', 'amount', 'total', 'items', 'forced', 'walk_in',
  'attachment', 'fields', 'from', 'to', 'slot_minutes']);
export async function audit({ userId = null, action, entity = null, entityId = null, details = {} }) {
  const safe = Object.fromEntries(Object.entries(details).filter(([key, value]) =>
    allowed.has(key) && (typeof value === 'number' || typeof value === 'boolean' ||
      (key === 'role' && ['admin', 'doctor', 'receptionist'].includes(value)) ||
      (['from','to'].includes(key) && ['scheduled','checked_in','in_consultation','completed','cancelled','no_show'].includes(value)) ||
      (key === 'fields' && Array.isArray(value) && value.every(v => typeof v === 'string' && /^[a-z_]+$/.test(v))))
  ));
  await query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, action, entity, entityId != null ? String(entityId) : null, JSON.stringify(safe)]
  );
}
