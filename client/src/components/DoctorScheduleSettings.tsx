import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Doctor, DoctorSchedule, ScheduleBlock } from '../types';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function DoctorScheduleSettings() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [schedules, setSchedules] = useState<DoctorSchedule[]>([]);
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([]);
  const [doctor, setDoctor] = useState(0);
  const [day, setDay] = useState(1);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [minutes, setMinutes] = useState(20);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([
        api<{ doctors: Doctor[] }>('/api/schedules/doctors'),
        api<{ schedules: DoctorSchedule[]; blocks: ScheduleBlock[] }>('/api/schedules'),
      ]);
      setDoctors(d.doctors); setSchedules(s.schedules); setBlocks(s.blocks);
      setDoctor(v => v || d.doctors[0]?.id || 0);
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Load failed'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const s = schedules.find(x => x.user_id === doctor && x.weekday === day);
    setStart(s?.start_time ?? '09:00'); setEnd(s?.end_time ?? '17:00');
    setMinutes(s?.slot_minutes ?? 20);
  }, [schedules, doctor, day]);
  async function change(path: string, method: string, body?: object) {
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      setMessage('Saved.'); await load(); return true;
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Update failed'); return false; }
  }
  function saveHours(e: FormEvent) {
    e.preventDefault();
    void change('/api/schedules', 'PUT', { user_id: doctor, weekday: day, start_time: start, end_time: end, slot_minutes: minutes });
  }
  async function saveBlock(e: FormEvent) {
    e.preventDefault();
    if (await change('/api/schedules/blocks', 'POST', { user_id: doctor, block_date: date, reason })) {
      setDate(''); setReason('');
    }
  }
  const current = schedules.find(x => x.user_id === doctor && x.weekday === day);
  return <div className="card settings-card">
    <h2>Doctor schedules</h2>
    {message && <p role="status">{message}</p>}
    <label className="field">Doctor
      <select value={doctor} onChange={e => setDoctor(Number(e.target.value))}>
        {doctors.map(d => <option key={d.id} value={d.id}>{d.full_name}</option>)}
      </select>
    </label>
    <form className="settings-form" onSubmit={saveHours}>
      <label className="field">Weekday
        <select value={day} onChange={e => setDay(Number(e.target.value))}>
          {days.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
      </label>
      <label className="field">Start <input type="time" required value={start} onChange={e => setStart(e.target.value)} /></label>
      <label className="field">End <input type="time" required value={end} onChange={e => setEnd(e.target.value)} /></label>
      <label className="field">Slot minutes <input type="number" min={5} max={240} required value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></label>
      <div className="btn-row">
        <button className="btn btn-primary" disabled={!doctor}>Save hours</button>
        {current && <button type="button" className="btn" onClick={() => void change('/api/schedules/' + current.id, 'DELETE')}>Remove hours</button>}
      </div>
    </form>
    <h3>Full-day blocks</h3>
    <form className="settings-form" onSubmit={saveBlock}>
      <label className="field">Date <input type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">Reason <input value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button className="btn" disabled={!doctor}>Add block</button>
    </form>
    <ul>{blocks.filter(b => b.user_id === doctor).map(b => <li key={b.id}>
      {b.block_date} {b.start_time ? b.start_time + '–' + b.end_time : 'All day'} {b.reason}
      {' '}<button className="btn btn-small" onClick={() => void change('/api/schedules/blocks/' + b.id, 'DELETE')}>Remove</button>
    </li>)}</ul>
  </div>;
}
