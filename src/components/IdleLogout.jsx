import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { runBeforeSignOut } from '../navigation/backStack'
import '../pages/auth.css'

// Admins and branch managers are signed out after a period of no use, with a 60-second
// warning first. Employees are NOT timed out: they keep a shift open and receive SMS.
const ROLES = ['admin', 'branch_manager']
const LIMIT_MS = 30 * 60 * 1000
const WARN_MS = 60 * 1000

export default function IdleLogout() {
  const { profile, signOut } = useAuth()
  const enabled = !!profile && ROLES.includes(profile.role)
  const last = useRef(0)   // set when the timer starts (impure Date.now() must not run in render)
  const warning = useRef(false)
  const [left, setLeft] = useState(null)   // seconds remaining while the warning is up

  useEffect(() => {
    if (!enabled) return
    last.current = Date.now()
    warning.current = false

    // While the warning is showing, stray taps must not silently cancel it.
    const bump = () => { if (!warning.current) last.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll']
    events.forEach(ev => window.addEventListener(ev, bump, { passive: true, capture: true }))

    // Date.now() (not a counter) so a phone that slept still logs out on time.
    const timer = setInterval(async () => {
      const idle = Date.now() - last.current
      if (idle >= LIMIT_MS) {
        clearInterval(timer)
        try { sessionStorage.setItem('mall-idle-logout', '1') } catch { /* ignore */ }
        await runBeforeSignOut()
        await signOut()
      } else if (idle >= LIMIT_MS - WARN_MS) {
        warning.current = true
        setLeft(Math.ceil((LIMIT_MS - idle) / 1000))
      } else {
        warning.current = false
        setLeft(prev => (prev === null ? prev : null))   // no re-render when already hidden
      }
    }, 1000)

    return () => {
      clearInterval(timer)
      events.forEach(ev => window.removeEventListener(ev, bump, { capture: true }))
    }
  }, [enabled, signOut])

  if (!enabled || left === null) return null

  const stay = () => { last.current = Date.now(); warning.current = false; setLeft(null) }

  return (
    <div className="idle-backdrop">
      <div className="idle-modal" role="alertdialog" aria-modal="true" aria-labelledby="idle-title">
        <h2 id="idle-title">لسه معانا؟</h2>
        <p>مفيش نشاط من فترة، وهيتسجّل خروجك تلقائيًا علشان الحساب يفضل آمن.</p>
        <div className="idle-count" aria-live="polite">{left}</div>
        <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={stay} autoFocus>
          أنا لسه هنا
        </button>
      </div>
    </div>
  )
}
