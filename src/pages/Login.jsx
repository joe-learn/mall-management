import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const { signIn } = useAuth()
  const navigate = useNavigate()

  async function handleLogin() {
    setLoading(true)
    setError('')
    const { error } = await signIn(email, password)
    if (error) {
      setError('البريد الإلكتروني أو كلمة السر غير صحيحة')    
      console.log(error)
    } else {
      navigate('/shift')
    }
    setLoading(false)
  }

  return (
    <div style={styles.container}>
      <div className="glass-container" style={styles.card}>
        <div style={styles.logoSection}>
          <div style={styles.logoIcon}>🏢</div>
          <h1 style={styles.appTitle}>نظام إدارة المول</h1>
          <p style={styles.appSubtitle}>سجل الدخول لإدارة ورديتك اليومية</p>
        </div>

        <div style={styles.inputContainer}>
          <label style={styles.inputLabel}>البريد الإلكتروني</label>
          <input
            className="input-field"
            type="email"
            placeholder="name@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>

        <div style={styles.inputContainer}>
          <label style={styles.inputLabel}>كلمة السر</label>
          <input
            className="input-field"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </div>

        {error && <div style={styles.errorContainer}>⚠️ {error}</div>}

        <button
          className="btn btn-primary"
          style={{ width: '100%', marginTop: '10px' }}
          onClick={handleLogin}
          disabled={loading}
        >
          {loading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول'}
        </button>
      </div>
    </div>
  )
}

const styles = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'linear-gradient(135deg, var(--slate-900) 0%, #1e1b4b 100%)',
    padding: '20px',
    animation: 'fadeInUp 0.6s ease-out',
  },
  card: {
    padding: '40px 32px',
    borderRadius: 'var(--radius-lg)',
    boxShadow: 'var(--shadow-xl), 0 0 40px rgba(79, 70, 229, 0.15)',
    width: '100%',
    maxWidth: '420px',
    display: 'flex',
    flexDirection: 'column',
    gap: '24px',
  },
  logoSection: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    marginBottom: '8px',
  },
  logoIcon: {
    fontSize: '44px',
    marginBottom: '12px',
    filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.15))',
    animation: 'pulse-soft 3s infinite ease-in-out',
  },
  appTitle: {
    fontSize: '24px',
    fontWeight: '800',
    color: 'var(--slate-900)',
    margin: '0 0 6px 0',
  },
  appSubtitle: {
    fontSize: '14px',
    color: 'var(--slate-500)',
    margin: 0,
  },
  inputContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  inputLabel: {
    fontSize: '14px',
    fontWeight: '600',
    color: 'var(--slate-800)',
  },
  errorContainer: {
    backgroundColor: 'var(--danger-light)',
    color: 'var(--danger)',
    padding: '12px 16px',
    borderRadius: 'var(--radius-md)',
    fontSize: '14px',
    fontWeight: '600',
    textAlign: 'right',
    border: '1px solid #fda4af',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  }
}