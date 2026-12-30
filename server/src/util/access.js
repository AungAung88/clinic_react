// Doctors may access patients assigned through an appointment or a visit.
export function patientScope(user, alias, params) {
  if (user.role !== 'doctor') return 'TRUE';
  params.push(user.id);
  const n = params.length;
  return `(EXISTS (SELECT 1 FROM appointments sa WHERE sa.patient_id = ${alias}.id AND sa.doctor_id = $${n})
       OR EXISTS (SELECT 1 FROM visits sv WHERE sv.patient_id = ${alias}.id AND sv.doctor_id = $${n}))`;
}
