import { query } from '../db/pool.js';

// Best-effort audit write: never fails the request it is attached to.
export function audit({ userId = null, action, entity = null, entityId = null, details = {} }) {
  query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, action, entity, entityId != null ? String(entityId) : null, JSON.stringify(details)]
  ).catch((err) => console.error('audit write failed:', err.message));
}
