import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { AppointmentModal } from '../components/AppointmentModal';
import { STATUS_META } from '../status';
import type {
  Appointment,
  Doctor,
  DoctorSchedule,
  ScheduleBlock,
} from '../types';
import {
  addDays,
  canEditPatients,
  fmtTime,
  formatDayTitle,
  formatShortDay,
  hhmmOf,
  minutesOf,
  startOfWeek,
  todayISO,
  weekdayOf,
} from '../util';

type View = 'day' | 'week';

type ModalState =
  | {
      type: 'detail';
      id: number;
    }
  | {
      type: 'create';
      prefill?: {
        doctor_id?: number;
        appointment_date?: string;
        start_time?: string;
        is_walk_in?: boolean;
      };
    }
  | null;

export function AppointmentsPage() {
  const { user } = useAuth();
  const canBook = canEditPatients(user);

  const [date, setDate] = useState(todayISO());
  const [view, setView] = useState<View>('day');
  const [doctorFilter, setDoctorFilter] = useState(0);

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [schedules, setSchedules] = useState<DoctorSchedule[]>([]);
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<ModalState>(null);

  const from = view === 'day' ? date : startOfWeek(date);
  const to = view === 'day' ? date : addDays(from, 6);

  const load = useCallback(async () => {
    try {
      const doctorQs = doctorFilter ? `&doctor_id=${doctorFilter}` : '';
      const [appts, sched, docs] = await Promise.all([
        api<{ appointments: Appointment[] }>(
          `/api/appointments?from=${from}&to=${to}${doctorQs}`
        ),
        api<{ schedules: DoctorSchedule[]; blocks: ScheduleBlock[] }>(
          `/api/schedules?from=${from}&to=${to}`
        ),
        api<{ doctors: Doctor[] }>('/api/schedules/doctors'),
      ]);
      setAppointments(appts.appointments);
      setSchedules(sched.schedules);
      setBlocks(sched.blocks);
      setDoctors(docs.doctors);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments');
    } finally {
      setLoading(false);
    }
  }, [from, to, doctorFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const step = (dir: number) =>
    setDate((d) => addDays(d, dir * (view === 'day' ? 1 : 7)));

  const selectedAppointment = modal?.type === 'detail'
    ? appointments.find((a) => a.id === modal.id) ?? null
    : null;

  const visibleDoctors = user?.role === 'doctor'
    ? doctors.filter((d) => d.id === user.id)
    : doctorFilter
    ? doctors.filter((d) => d.id === doctorFilter)
    : doctors;

  return (
    <>
      <div className="page-header cal-toolbar">
        <div>
          <h1 className="page-title">Appointments</h1>
          <p className="muted">
            {view === 'day'
              ? formatDayTitle(date)
              : `${formatShortDay(from)} – ${formatShortDay(addDays(from, 6))}`}
          </p>
        </div>

        <div className="toolbar-controls">
          <div className="btn-row">
            <button className="btn btn-small" onClick={() => step(-1)}>
              ‹ Prev
            </button>
            <button className="btn btn-small" onClick={() => setDate(todayISO())}>
              Today
            </button>
            <button className="btn btn-small" onClick={() => step(1)}>
              Next ›
            </button>
          </div>

          <div className="btn-row">
            <button
              className={`btn btn-small ${view === 'day' ? 'btn-primary' : ''}`}
              onClick={() => setView('day')}
            >
              Day
            </button>
            <button
              className={`btn btn-small ${view === 'week' ? 'btn-primary' : ''}`}
              onClick={() => setView('week')}
            >
              Week
            </button>
          </div>

          <select
            className="toolbar-select"
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(Number(e.target.value))}
          >
            <option value={0}>All doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>

          {canBook && (
            <div className="btn-row">
              <button
                className="btn btn-primary btn-small"
                onClick={() => setModal({ type: 'create' })}
              >
                + Appointment
              </button>
              <button
                className="btn btn-small"
                onClick={() =>
                  setModal({ type: 'create', prefill: { is_walk_in: true } })
                }
              >
                Walk-in
              </button>
            </div>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="card">
          <div className="table-loading">Loading…</div>
        </div>
      ) : view === 'day' ? (
        <DayView
          date={date}
          doctors={visibleDoctors}
          appointments={appointments}
          schedules={schedules}
          blocks={blocks}
          canBook={canBook}
          onOpenAppt={(id) => setModal({ type: 'detail', id })}
          onBookSlot={(doctorId, start) =>
            setModal({
              type: 'create',
              prefill: { doctor_id: doctorId, appointment_date: date, start_time: start },
            })
          }
        />
      ) : (
        <WeekView
          from={from}
          appointments={appointments}
          showDoctor={!doctorFilter}
          onOpenAppt={(id) => setModal({ type: 'detail', id })}
          onDayClick={(d) => {
            setDate(d);
            setView('day');
          }}
        />
      )}

      {modal && (
        <AppointmentModal
          appointment={selectedAppointment}
          prefill={modal.type === 'create' ? modal.prefill : undefined}
          onClose={() => setModal(null)}
          onChanged={load}
        />
      )}
    </>
  );
}

/* ---------------- Day view ---------------- */

interface DayViewProps {
  date: string;
  doctors: Doctor[];
  appointments: Appointment[];
  schedules: DoctorSchedule[];
  blocks: ScheduleBlock[];
  canBook: boolean;
  onOpenAppt: (id: number) => void;
  onBookSlot: (doctorId: number, start: string) => void;
}

function DayView({
  date,
  doctors,
  appointments,
  schedules,
  blocks,
  canBook,
  onOpenAppt,
  onBookSlot,
}: DayViewProps) {
  const weekday = weekdayOf(date);

  if (doctors.length === 0) {
    return (
      <div className="card">
        <div className="table-loading">No doctors found</div>
      </div>
    );
  }

  return (
    <div
      className="cal-columns"
      style={{ gridTemplateColumns: `repeat(${doctors.length}, minmax(0, 1fr))` }}
    >
      {doctors.map((doctor) => {
        const schedule = schedules.find(
          (s) => s.user_id === doctor.id && s.weekday === weekday
        );
        const dayBlocks = blocks.filter((b) => b.user_id === doctor.id && b.block_date === date);
        const fullDayBlock = dayBlocks.find((b) => !b.start_time);
        const appts = appointments
          .filter((a) => a.doctor_id === doctor.id)
          .sort((a, b) => a.start_time.localeCompare(b.start_time));

        const events: {
          key: string;
          start: string;
          end: string;
          kind: 'appt' | 'free' | 'blocked';
          appt?: Appointment;
          block?: ScheduleBlock;
        }[] = [];

        if (schedule && !fullDayBlock) {
          const stepMin = schedule.slot_minutes;
          for (
            let m = minutesOf(schedule.start_time);
            m < minutesOf(schedule.end_time);
            m += stepMin
          ) {
            const start = hhmmOf(m);
            const end = hhmmOf(Math.min(m + stepMin, minutesOf(schedule.end_time)));
            const covering = appts.find(
              (a) => a.start_time <= start && a.end_time > start
            );
            if (covering) {
              if (covering.start_time === start) {
                events.push({
                  key: `a${covering.id}`,
                  start: covering.start_time,
                  end: covering.end_time,
                  kind: 'appt',
                  appt: covering,
                });
              }
              continue;
            }
            const blocked = dayBlocks.find(
              (b) => b.start_time && b.start_time <= start && (b.end_time ?? '23:59') > start
            );
            events.push({
              key: `s${m}`,
              start,
              end,
              kind: blocked ? 'blocked' : 'free',
              block: blocked,
            });
          }
        }

        // appointments outside the schedule (e.g. force-booked) still render
        for (const a of appts) {
          if (!events.some((e) => e.kind === 'appt' && e.appt?.id === a.id)) {
            events.push({
              key: `a${a.id}`,
              start: a.start_time,
              end: a.end_time,
              kind: 'appt',
              appt: a,
            });
          }
        }
        events.sort((a, b) => a.start.localeCompare(b.start));

        return (
          <div className="cal-column" key={doctor.id}>
            <div className="cal-column-head">{doctor.full_name}</div>

            {fullDayBlock ? (
              <div className="cal-off">
                Off duty{fullDayBlock.reason ? ` — ${fullDayBlock.reason}` : ''}
              </div>
            ) : !schedule && events.length === 0 ? (
              <div className="cal-off">No working hours configured</div>
            ) : events.length === 0 ? (
              <div className="cal-off">No slots — outside working hours</div>
            ) : (
              events.map((ev) => {
                if (ev.kind === 'appt' && ev.appt) {
                  const meta = STATUS_META[ev.appt.status];
                  return (
                    <button
                      key={ev.key}
                      className={`appt-chip st-${ev.appt.status}`}
                      onClick={() => onOpenAppt(ev.appt!.id)}
                    >
                      <span className="appt-time">
                        {fmtTime(ev.start)} – {fmtTime(ev.end)}
                      </span>
                      <span className="appt-name">
                        {ev.appt.patient_name}
                        {ev.appt.is_walk_in ? ' · walk-in' : ''}
                      </span>
                      <span className="appt-status">{meta.label}</span>
                    </button>
                  );
                }
                if (ev.kind === 'blocked') {
                  return (
                    <div className="cal-blocked" key={ev.key} title={ev.block?.reason ?? ''}>
                      {fmtTime(ev.start)} — blocked
                      {ev.block?.reason ? ` (${ev.block.reason})` : ''}
                    </div>
                  );
                }
                return (
                  <button
                    key={ev.key}
                    className="slot-row"
                    disabled={!canBook}
                    onClick={() => onBookSlot(doctor.id, ev.start)}
                  >
                    {fmtTime(ev.start)} <span className="slot-plus">＋</span>
                  </button>
                );
              })
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Week view ---------------- */

interface WeekViewProps {
  from: string;
  appointments: Appointment[];
  showDoctor: boolean;
  onOpenAppt: (id: number) => void;
  onDayClick: (date: string) => void;
}

function WeekView({ from, appointments, showDoctor, onOpenAppt, onDayClick }: WeekViewProps) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));

  return (
    <div className="week-grid">
      {days.map((day) => {
        const dayAppts = appointments
          .filter((a) => a.appointment_date === day)
          .sort((a, b) => a.start_time.localeCompare(b.start_time));
        const isToday = day === todayISO();
        return (
          <div className={`week-day${isToday ? ' week-today' : ''}`} key={day}>
            <button className="week-day-head" onClick={() => onDayClick(day)}>
              {formatShortDay(day)}
            </button>
            <div className="week-day-body">
              {dayAppts.length === 0 ? (
                <div className="cal-off">—</div>
              ) : (
                dayAppts.map((a) => (
                  <button
                    key={a.id}
                    className={`appt-chip st-${a.status}`}
                    onClick={() => onOpenAppt(a.id)}
                  >
                    <span className="appt-time">{fmtTime(a.start_time)}</span>
                    <span className="appt-name">
                      {a.patient_name}
                      {a.is_walk_in ? ' · walk-in' : ''}
                    </span>
                    {showDoctor && (
                      <span className="appt-status">{a.doctor_name}</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
