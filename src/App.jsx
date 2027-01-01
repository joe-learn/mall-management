import { Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import AccessibilityButton from './components/AccessibilityButton'
import IdleLogout from './components/IdleLogout'
import { homeFor } from './routes'

const Login = lazy(() => import('./pages/Login'))
const ShiftForm = lazy(() => import('./pages/ShiftForm'))
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'))
const BranchManagerDashboard = lazy(() => import('./pages/BranchManagerDashboard'))
const ChangePassword = lazy(() => import('./pages/ChangePassword'))

const PageLoader = (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', fontSize: '18px' }}>
    جاري التحميل...
  </div>
)

function PrivateRoute({ children, roles = [] }) {
  const { user, profile, loading } = useAuth()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return null
  if (profile.must_change_password) return <Navigate to="/change-password" replace />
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

  const getHome = () => homeFor(profile)

  return (
    <Suspense fallback={PageLoader}>
      <Routes>
        <Route path="/login" element={!user ? <Login /> : <Navigate to={getHome()} replace />} />
        <Route path="/change-password" element={user ? <ChangePassword /> : <Navigate to="/login" replace />} />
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
    </Suspense>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
        <AccessibilityButton />
        <IdleLogout />
      </BrowserRouter>
    </AuthProvider>
  )
}
 