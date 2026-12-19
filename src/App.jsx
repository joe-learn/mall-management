import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import Login from './pages/Login'
import ShiftForm from './pages/ShiftForm'
import AdminDashboard from './pages/AdminDashboard'
import BranchManagerDashboard from './pages/BranchManagerDashboard'
import AccessibilityButton from './components/AccessibilityButton'

function PrivateRoute({ children, roles = [] }) {
  const { user, profile, loading } = useAuth()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return null
  if (roles.length > 0 && !roles.includes(profile.role)) {
    return <Navigate to="/login" replace />
  }
  return children
}

function AppRoutes() {
  const { user, profile, loading, signOut } = useAuth()
  if (loading) return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', fontSize: '18px' }}>
      جاري التحميل...
    </div>
  )

  if (user && !profile) return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', justifyContent: 'center', alignItems: 'center', height: '100vh', fontSize: '16px', padding: '24px', textAlign: 'center' }}>
      <div>الحساب ده مش مسجّل في النظام. كلّم الأدمن.</div>
      <button onClick={signOut} style={{ padding: '10px 20px', fontSize: '16px' }}>تسجيل الخروج</button>
    </div>
  )

  function getHome() {
    if (!profile) return '/login'
    if (profile.role === 'admin') return '/admin'
    if (profile.role === 'branch_manager') return '/branch'
    return '/shift'
  }

  return (
    <Routes>
      <Route path="/login" element={!user ? <Login /> : <Navigate to={getHome()} replace />} />
      <Route path="/shift" element={
        <PrivateRoute roles={['employee']}>
          <ShiftForm />
        </PrivateRoute>
      } />
      <Route path="/admin" element={
        <PrivateRoute roles={['admin']}>
          <AdminDashboard />
        </PrivateRoute>
      } />
      <Route path="/branch" element={
        <PrivateRoute roles={['branch_manager']}>
          <BranchManagerDashboard />
        </PrivateRoute>
      } />
      <Route path="*" element={<Navigate to={!user ? '/login' : getHome()} replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
        <AccessibilityButton />
      </BrowserRouter>
    </AuthProvider>
  )
}
 