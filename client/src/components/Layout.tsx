import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try { await logout(); } finally { navigate('/login'); }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">🏥 Clinic</div>
        <nav className="topbar-nav">
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/patients">Patients</NavLink>
          <NavLink to="/appointments">Appointments</NavLink>
          {user?.role !== 'doctor' && <NavLink to="/billing">Billing</NavLink>}
          {user?.role === 'admin' && <NavLink to="/users">Users</NavLink>}
          {user?.role === 'admin' && <NavLink to="/reports">Reports</NavLink>}
          {user?.role === 'admin' && <NavLink to="/audit">Audit log</NavLink>}
          {user?.role === 'admin' && (
            <NavLink to="/settings">Settings</NavLink>
          )}
        </nav>
        <div className="topbar-user">
          <span className="user-meta">
            {user?.full_name}
            <span className={`badge badge-${user?.role}`}>{user?.role}</span>
          </span>
          <button className="btn btn-ghost" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </div>
  );
}
