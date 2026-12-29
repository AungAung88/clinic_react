import type { Patient, User } from './types';

export const canEditPatients = (user: User | null): boolean =>
  user?.role === 'admin' || user?.role === 'receptionist';

export const patientName = (p: Pick<Patient, 'first_name' | 'last_name'>): string =>
  `${p.first_name} ${p.last_name}`;

export function ageFromDob(dob: string): number | null {
  if (!dob) return null;
  const birth = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age--;
  return age;
}

export const formatDate = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export const display = (v: string | null | undefined): string => v || '—';
