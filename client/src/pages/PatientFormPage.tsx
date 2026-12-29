import { useNavigate } from 'react-router-dom';
import { PatientForm } from '../components/PatientForm';
import type { Patient } from '../types';

export function PatientFormPage() {
  const navigate = useNavigate();

  const handleSaved = (patient: Patient) => {
    navigate(`/patients/${patient.id}`);
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Register new patient</h1>
          <p className="muted">Fields marked * are required</p>
        </div>
      </div>
      <PatientForm onSaved={handleSaved} onCancel={() => navigate('/patients')} />
    </>
  );
}
