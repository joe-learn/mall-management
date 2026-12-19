import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import kashefLogo from '../assets/kashef.jpeg'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const { signIn } = useAuth()

  async function handleLogin() {
    setLoading(true)
    setError('')
    const { error } = await signIn(email, password)
    if (error) {
      setError('البريد الإلكتروني أو كلمة السر غير صحيحة')
      console.log(error)
    }
    setLoading(false)
  }

  return (
    <div style={styles.container}>
      <div className="glass-container" style={styles.card}>
        <div style={styles.logoSection}>
          <div style={styles.logoContainer}>
            <img style={styles.logoImg} src={kashefLogo} alt="Kashef Pay Logo" />
          </div>
          <h1 style={styles.appTitle}>كاشف باي</h1>
          <p style={styles.appSubtitle}>سجل الدخول لإدارة ورديتك اليومية</p>
        </div>

        <form onSubmit={e => { e.preventDefault(); handleLogin() }}>
        <div style={styles.inputContainer}>
          <label style={styles.inputLabel}>البريد الإلكتروني</label>
          <input
            className="input-field"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            required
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
            autoComplete="current-password"
            required
            placeholder="••••••••"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </div>

        {error && <div style={styles.errorContainer}>⚠️ {error}</div>}

        <button
          className="btn btn-primary"
          style={{ width: '100%', marginTop: '10px' }}
          type="submit"
          disabled={loading}
        >
          {loading ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول'}
        </button>
        </form>
      </div>
    </div>
  )
}

const styles = {
  container: {
    minHeight: '100dvh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'linear-gradient(135deg, var(--slate-950) 0%, #111029 100%)',
    padding: '20px',
    animation: 'fadeInUp 0.6s ease-out',
  },
  card: {
    padding: '40px 32px',
    borderRadius: 'var(--radius-xl)',
    boxShadow: '0 20px 40px rgba(0, 0, 0, 0.4), 0 0 50px rgba(79, 70, 229, 0.15)',
    width: '100%',
    maxWidth: '420px',
    display: 'flex',
    flexDirection: 'column',
    gap: '24px',
    background: 'rgba(255, 255, 255, 0.98)',
    border: '1px solid rgba(255, 255, 255, 0.8)',
  },
  logoSection: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    marginBottom: '8px',
  },
  logoContainer: {
    width: '225px',
    height: '225px',
    borderRadius: '50%',
    overflow: 'hidden',
    marginBottom: '16px',
    boxShadow: '0 8px 30px rgba(79, 70, 229, 0.3)',
    border: '4px solid #ffffff',
    background: '#ffffff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    animation: 'pulse-soft 3s infinite ease-in-out',
  },
  logoImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  appTitle: {
    fontSize: '28px',
    fontWeight: '800',
    color: 'var(--slate-900)',
    margin: '0 0 6px 0',
    letterSpacing: '-0.5px',
    background: 'linear-gradient(135deg, #312e81 0%, #4f46e5 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
  },
  appSubtitle: {
    fontSize: '14px',
    color: 'var(--slate-500)',
    margin: 0,
    fontWeight: '500',
  },
  inputContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  inputLabel: {
    fontSize: '14px',
    fontWeight: '600',
    color: 'var(--slate-700)',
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