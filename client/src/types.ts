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

export type AppointmentStatus =
  | 'scheduled'
  | 'checked_in'
  | 'in_consultation'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export interface Appointment {
  id: number;
  patient_id: number;
  doctor_id: number;
  appointment_date: string;
  start_time: string;
  end_time: string;
  reason: string | null;
  status: AppointmentStatus;
  is_walk_in: boolean;
  version: number;
  patient_name: string;
  doctor_name: string;
}

export interface DoctorSchedule {
  id: number;
  user_id: number;
  weekday: number;
  start_time: string;
  end_time: string;
  slot_minutes: number;
  doctor_name: string;
}

export interface ScheduleBlock {
  id: number;
  user_id: number;
  block_date: string;
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
  doctor_name: string;
}

export interface Doctor {
  id: number;
  full_name: string;
}

export interface Conflict {
  type: string;
  message: string;
}

/* ---------- clinical records (M4) ---------- */

export interface Prescription {
  id: number;
  visit_id: number;
  drug: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string | null;
  created_at: string;
}

export interface TestOrder {
  id: number;
  visit_id: number;
  test_name: string;
  status: 'ordered' | 'resulted';
  result_text: string | null;
  attachment_path: string | null;
  attachment_name: string | null;
  resulted_at: string | null;
  created_at: string;
}

export interface Vitals {
  temp_c?: number | string;
  bp?: string;
  pulse?: number | string;
  resp_rate?: number | string;
  spo2?: number | string;
  weight_kg?: number | string;
  [key: string]: number | string | undefined;
}

export interface Visit {
  id: number;
  patient_id: number;
  doctor_id: number;
  appointment_id: number | null;
  visit_date: string;
  chief_complaint: string | null;
  symptoms: string | null;
  diagnosis: string | null;
  vitals: Vitals;
  notes: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  patient_name: string;
  doctor_name: string;
  prescriptions?: Prescription[];
  test_orders?: TestOrder[];
}
