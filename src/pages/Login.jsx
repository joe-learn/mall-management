import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { friendlyAuthError } from '../authErrors'
import { AlertIcon, CloseIcon, EyeIcon, EyeOffIcon, LockIcon, MailIcon, WhatsAppIcon, WifiOffIcon } from '../components/AuthIcons'
import kashefLogo from '../assets/kashef.jpeg'
import './auth.css'

const EMAIL_KEY = 'mall-login-email'
const IDLE_KEY = 'mall-idle-logout'

// localStorage can throw (private mode, blocked data): never let that break the screen.
const safeGet = (store, key) => { try { return store.getItem(key) } catch { return null } }
const safeSet = (store, key, v) => { try { store.setItem(key, v) } catch { /* ignore */ } }
const safeDel = (store, key) => { try { store.removeItem(key) } catch { /* ignore */ } }

function getGreeting() {
  const hour = new Date().getHours()
  if (hour >= 5 && hour < 12) return 'صباح الخير'
  if (hour >= 12 && hour < 17) return 'يومك سعيد'
  return 'مساء الخير'
}

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

export default function Login() {
  const saved = safeGet(localStorage, EMAIL_KEY)
  const [email, setEmail] = useState(saved || '')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [showPw, setShowPw] = useState(false)
  const [caps, setCaps] = useState(false)
  const [error, setError] = useState(null)
  const [shake, setShake] = useState(0)
  const [loading, setLoading] = useState(false)
  const [idleNotice] = useState(() => {
    const v = safeGet(sessionStorage, IDLE_KEY)
    if (v) safeDel(sessionStorage, IDLE_KEY)
    return !!v
  })
  const [greeting] = useState(getGreeting)
  const [focusedField, setFocusedField] = useState(null)
  const online = useOnline()
  const { signIn } = useAuth()
  const emailRef = useRef(null)
  const pwRef = useRef(null)

  // Returning user: jump straight to the password.
  useEffect(() => { (saved ? pwRef : emailRef).current?.focus() }, [saved])

  async function handleLogin(e) {
    e.preventDefault()
    if (loading) return
    const cleanEmail = email.trim().toLowerCase()   // phones love to capitalise / add spaces
    setLoading(true)
    setError(null)
    const { error: err } = await signIn(cleanEmail, password)
    if (err) {
      setError(friendlyAuthError(err))
      setShake(n => n + 1)
      setPassword('')
      setLoading(false)
      pwRef.current?.focus()
      return
    }
    if (remember) safeSet(localStorage, EMAIL_KEY, cleanEmail); else safeDel(localStorage, EMAIL_KEY)
    // On success the router moves us to the right home screen on its own.
  }

  const checkCaps = e => setCaps(!!e.getModifierState?.('CapsLock'))
  const alertKind = error?.kind === 'network' || error?.kind === 'limit' ? ' auth-alert--warn' : ''
  const isReady = !loading && !!email && !!password && online

  return (
    <main className="auth-page">
      <div className="auth-bg" aria-hidden="true">
        <span className="auth-orb auth-orb--1" />
        <span className="auth-orb auth-orb--2" />
        <span className="auth-orb auth-orb--3" />
        <span className="auth-grid" />
      </div>

      {!online && (
        <div className="auth-offline" role="status">
          <WifiOffIcon style={{ width: 18, height: 18, verticalAlign: '-3px', marginInlineEnd: 6 }} />
          مفيش اتصال بالإنترنت
        </div>
      )}

      <div className={'auth-card' + (loading ? ' auth-card--busy' : '')}>
        <header className="auth-brand">
          <div className="auth-greeting">
            <span className="auth-greeting-dot" aria-hidden="true" />
            <span>{greeting}</span>
          </div>
          <div className="auth-logo-wrap">
            <span className="auth-logo-ring" aria-hidden="true" />
            <img className="auth-logo" src={kashefLogo} alt="كاشف باي" />
          </div>
          <h1 className="auth-title">كاشف باي</h1>
          <p className="auth-sub">سجّل دخولك لإدارة ورديتك اليومية</p>
        </header>

        {idleNotice && !error && (
          <div className="auth-alert auth-alert--info" role="status">
            <AlertIcon />
            <span>اتسجّل خروجك تلقائيًا علشان محدش استخدم التطبيق فترة. ادخل تاني.</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleLogin} noValidate={false}>
          <div className={'auth-field' + (focusedField === 'email' ? ' auth-field--active' : '')}>
            <label className="auth-label" htmlFor="login-email">البريد الإلكتروني</label>
            <div className="auth-control">
              <MailIcon className="auth-icon" />
              <input
                id="login-email" ref={emailRef} className="auth-input" type="email" dir="ltr"
                name="username" autoComplete="username" inputMode="email" enterKeyHint="next"
                autoCapitalize="none" autoCorrect="off" spellCheck={false} required
                placeholder="name@example.com" value={email}
                aria-invalid={error?.kind === 'creds' || undefined}
                onChange={e => setEmail(e.target.value)}
                onFocus={() => setFocusedField('email')}
                onBlur={() => setFocusedField(prev => (prev === 'email' ? null : prev))}
              />
              {email && (
                <button
                  type="button" className="auth-clear"
                  onClick={() => { setEmail(''); emailRef.current?.focus() }}
                  aria-label="مسح البريد الإلكتروني"
                >
                  <CloseIcon />
                </button>
              )}
            </div>
          </div>

          <div className={'auth-field' + (focusedField === 'password' ? ' auth-field--active' : '')}>
            <label className="auth-label" htmlFor="login-password">كلمة السر</label>
            <div className="auth-control">
              <LockIcon className="auth-icon" />
              <input
                id="login-password" ref={pwRef} className="auth-input" dir="ltr"
                type={showPw ? 'text' : 'password'} name="password" autoComplete="current-password"
                enterKeyHint="go" autoCapitalize="none" autoCorrect="off" spellCheck={false} required
                placeholder="••••••••" value={password}
                aria-invalid={error?.kind === 'creds' || undefined}
                onChange={e => setPassword(e.target.value)}
                onFocus={() => setFocusedField('password')}
                onKeyUp={checkCaps} onKeyDown={checkCaps}
                onBlur={() => { setCaps(false); setFocusedField(prev => (prev === 'password' ? null : prev)) }}
              />
              <button
                type="button" className="auth-eye" onClick={() => setShowPw(v => !v)}
                aria-label={showPw ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'} aria-pressed={showPw}
              >
                {showPw ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
            {caps && <div className="auth-hint" role="status">زرار Caps Lock شغّال</div>}
          </div>

          <div className="auth-row">
            <label className="auth-check">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
              افتكر الإيميل
            </label>
          </div>

          {error && (
            <div key={shake} className={'auth-alert auth-alert--shake' + alertKind} role="alert">
              <AlertIcon />
              <span>{error.text}</span>
            </div>
          )}

          <button className={'btn btn-primary auth-submit' + (isReady ? ' auth-submit--ready' : '')} type="submit" disabled={loading || !email || !password}>
            {loading ? (<><span className="auth-spinner" aria-hidden="true" />جاري الدخول...</>) : 'تسجيل الدخول'}
          </button>
        </form>

        <details className="auth-help">
          <summary>نسيت كلمة السر؟</summary>
          <p>كلّم الأدمن وهو يعيّن لك كلمة سر جديدة. وهتختار كلمة سر خاصة بيك أول ما تدخل.</p>
        </details>

        <footer className="auth-foot" dir="ltr">
          <span className="auth-credit-label">Created by</span>
          <a
            className="auth-credit-link"
            href="https://wa.me/201068012917"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="تواصل مع Youssef Negm عبر واتساب"
          >
            <WhatsAppIcon className="auth-wa-icon" />
            <span>Youssef Negm</span>
          </a>
        </footer>
      </div>
    </main>
  )
}
