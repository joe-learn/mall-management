import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { friendlyAuthError } from '../authErrors'
import { APP_VERSION } from '../version'
import { AlertIcon, EyeIcon, EyeOffIcon, LockIcon, MailIcon, WifiOffIcon } from '../components/AuthIcons'
import kashefLogo from '../assets/kashef.jpeg'
import './auth.css'

const EMAIL_KEY = 'mall-login-email'
const IDLE_KEY = 'mall-idle-logout'

// localStorage can throw (private mode, blocked data): never let that break the screen.
const safeGet = (store, key) => { try { return store.getItem(key) } catch { return null } }
const safeSet = (store, key, v) => { try { store.setItem(key, v) } catch { /* ignore */ } }
const safeDel = (store, key) => { try { store.removeItem(key) } catch { /* ignore */ } }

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

  return (
    <main className="auth-page">
      {!online && (
        <div className="auth-offline" role="status">
          <WifiOffIcon style={{ width: 18, height: 18, verticalAlign: '-3px', marginInlineEnd: 6 }} />
          مفيش اتصال بالإنترنت
        </div>
      )}

      <div className="auth-card">
        <header className="auth-brand">
          <img className="auth-logo" src={kashefLogo} alt="" />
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
          <div>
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
              />
            </div>
          </div>

          <div>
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
                onKeyUp={checkCaps} onKeyDown={checkCaps} onBlur={() => setCaps(false)}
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

          <button className="btn btn-primary auth-submit" type="submit" disabled={loading || !email || !password}>
            {loading ? (<><span className="auth-spinner" aria-hidden="true" />جاري الدخول...</>) : 'تسجيل الدخول'}
          </button>
        </form>

        <details className="auth-help">
          <summary>نسيت كلمة السر؟</summary>
          <p>كلّم الأدمن وهو يعيّن لك كلمة سر جديدة. وهتختار كلمة سر خاصة بيك أول ما تدخل.</p>
        </details>

        <footer className="auth-foot">
          <span className={'auth-dot' + (online ? '' : ' auth-dot--off')} aria-hidden="true" />
          <span>{online ? 'متصل' : 'غير متصل'}</span>
          <span aria-hidden="true">·</span>
          <span dir="ltr">v{APP_VERSION}</span>
        </footer>
      </div>
    </main>
  )
}
