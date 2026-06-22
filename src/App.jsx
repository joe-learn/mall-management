import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import Login from './pages/Login'
import ShiftForm from './pages/ShiftForm'
import AdminDashboard from './pages/AdminDashboard'

function PrivateRoute({ children, adminOnly = false }) {
  const { user, profile, loading } = useAuth()

  if (loading) return null

  if (!user) return <Navigate to="/login" replace />

  if (!profile) return null

  if (adminOnly && profile.role !== 'admin') return <Navigate to="/shift" replace />

  return children
}

function AppRoutes() {
  const { user, profile, loading } = useAuth()

  if (loading) return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', fontSize: '18px' }}>
      جاري التحميل...
    </div>
  )

  return (
    <Routes>
      <Route path="/login" element={!user ? <Login /> : <Navigate to={profile?.role === 'admin' ? '/admin' : '/shift'} replace />} />
      <Route path="/shift" element={
        <PrivateRoute>
          <ShiftForm />
        </PrivateRoute>
      } />
     <Route path="/admin" element={<AdminDashboard />} />
      <Route path="*" element={
        <Navigate to={!user ? '/login' : profile?.role === 'admin' ? '/admin' : '/shift'} replace />
      } />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}
 