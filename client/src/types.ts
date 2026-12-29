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
