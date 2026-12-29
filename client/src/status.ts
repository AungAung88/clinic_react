import type { AppointmentStatus } from './types';

export const STATUS_META: Record<
  AppointmentStatus,
  { label: string; next: AppointmentStatus[] }
> = {
  scheduled: { label: 'Scheduled', next: ['checked_in', 'cancelled', 'no_show'] },
  checked_in: { label: 'Checked in', next: ['in_consultation', 'cancelled', 'no_show'] },
  in_consultation: { label: 'In consultation', next: ['completed', 'cancelled'] },
  completed: { label: 'Completed', next: [] },
  cancelled: { label: 'Cancelled', next: [] },
  no_show: { label: 'No-show', next: [] },
};

// Label for the button that moves an appointment TO the given status
export const STATUS_ACTION_LABEL: Record<AppointmentStatus, string> = {
  scheduled: 'Schedule',
  checked_in: 'Check in',
  in_consultation: 'Start consultation',
  completed: 'Complete',
  cancelled: 'Cancel',
  no_show: 'Mark no-show',
};
