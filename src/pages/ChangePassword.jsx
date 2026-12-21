import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../supabase'
import { changeOwnPassword } from '../staffApi'
import { homeFor } from '../routes'
import { AlertIcon, EyeIcon, EyeOffIcon, LockIcon, ShieldIcon } from '../components/AuthIcons'
import './auth.css'

function PasswordField({ id, label, value, onChange, show, onToggle, autoComplete, invalid }) {
  return (
    <div>
      <label className="auth-label" htmlFor={id}>{label}</label>
      <div className="auth-control">
        <LockIcon className="auth-icon" />
        <input
          id={id} className="auth-input" dir="ltr" type={show ? 'text' : 'password'}
          autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} required
          placeholder="••••••••" value={value} aria-invalid={invalid || undefined}
          onChange={e => onChange(e.target.value)}
        />
        <button type="button" className="auth-eye" onClick={onToggle} aria-label={show ? 'إخفاء' : 'إظهار'} aria-pressed={show}>
          {show ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </div>
  )
}

export default function ChangePassword() {
  const { user, profile, signOut, refreshProfile } = useAuth()
  const navigate = useNavigate()
  const forced = !!profile?.must_change_password

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  const rules = useMemo(() => ({
    len: next.length >= 8,
    mix: /\p{L}/u.test(next) && /\d/.test(next),
    diff: next.length > 0 && next !== current,
    same: next.length > 0 && next === again,
  }), [next, current, again])
  const level = (rules.len ? 1 : 0) + (rules.mix ? 1 : 0) + (rules.len && rules.mix && next.length >= 12 ? 1 : 0)
  const ready = current && rules.len && rules.mix && rules.diff && rules.same

  async function submit(e) {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true); setError('')
    const { error: err } = await changeOwnPassword({ current, next })
    if (err) { setError(err); setBusy(false); return }

    // The server changed the password: sign in again with it so the session is fresh.
    const { error: signErr } = await supabase.auth.signInWithPassword({ email: user.email, password: next })
    if (signErr) { await signOut(); return }
    await refreshProfile()
    setDone(true); setBusy(false)
    setTimeout(() => navigate('/', { replace: true }), 900)
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <header className="auth-brand">
          <div className="auth-badge"><ShieldIcon /></div>
          <h1 className="auth-title">{forced ? 'اختار كلمة سر جديدة' : 'تغيير كلمة السر'}</h1>
          <p className="auth-sub">
            {forced
              ? `أهلًا ${profile?.name || ''}، علشان حسابك يبقى آمن اختار كلمة سر خاصة بيك قبل ما تكمّل.`
              : 'اكتب كلمة السر الحالية وبعدها الجديدة.'}
          </p>
        </header>

        {done ? (
          <div className="auth-alert auth-alert--info" role="status" style={{ background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' }}>
            <ShieldIcon />
            <span>تم تغيير كلمة السر. جاري تحويلك...</span>
          </div>
        ) : (
          <form className="auth-form" onSubmit={submit}>
            <PasswordField id="pw-current" label="كلمة السر الحالية" value={current} onChange={setCurrent}
              show={show} onToggle={() => setShow(v => !v)} autoComplete="current-password" />
            <div>
              <PasswordField id="pw-new" label="كلمة السر الجديدة" value={next} onChange={setNext}
                show={show} onToggle={() => setShow(v => !v)} autoComplete="new-password" />
              <div className="pw-meter" data-level={level} aria-hidden="true"><i /><i /><i /></div>
              <ul className="pw-rules">
                <li className={rules.len ? 'ok' : ''}>8 حروف أو أكتر</li>
                <li className={rules.mix ? 'ok' : ''}>فيها حروف وأرقام</li>
                <li className={rules.diff ? 'ok' : ''}>مختلفة عن الحالية</li>
              </ul>
            </div>
            <div>
              <PasswordField id="pw-again" label="أكّد كلمة السر الجديدة" value={again} onChange={setAgain}
                show={show} onToggle={() => setShow(v => !v)} autoComplete="new-password"
                invalid={again.length > 0 && !rules.same} />
              {again.length > 0 && !rules.same && <div className="auth-hint" role="status">التأكيد مش مطابق</div>}
            </div>

            {error && (
              <div className="auth-alert" role="alert"><AlertIcon /><span>{error}</span></div>
            )}

            <button className="btn btn-primary auth-submit" type="submit" disabled={!ready || busy}>
              {busy ? (<><span className="auth-spinner" aria-hidden="true" />جاري الحفظ...</>) : 'حفظ كلمة السر'}
            </button>

            {forced ? (
              <button type="button" className="auth-link" onClick={signOut}>تسجيل الخروج</button>
            ) : (
              <button type="button" className="auth-link" onClick={() => navigate(homeFor(profile), { replace: true })}>رجوع</button>
            )}
          </form>
        )}
      </div>
    </main>
  )
}
