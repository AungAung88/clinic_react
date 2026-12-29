export type Role = 'admin' | 'receptionist' | 'doctor';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  version: number;
  created_at: string;
}
