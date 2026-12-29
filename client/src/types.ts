export type Role = 'admin' | 'receptionist' | 'doctor';

export type Gender = 'female' | 'male' | 'other' | 'unspecified';

export type FlagType = 'allergy' | 'vip' | 'outstanding_balance' | 'other';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  version: number;
  created_at: string;
}

export interface PatientFlag {
  id: number;
  flag_type: FlagType;
  label: string;
}

export interface Patient {
  id: number;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: Gender;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  national_id: string | null;
  insurance_number: string | null;
  notes: string | null;
  is_deleted: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  flags: PatientFlag[];
}
