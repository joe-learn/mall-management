import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { DEFAULTS, ZOOM_LEVELS, applySettings, loadPos, loadSettings, savePos, saveSettings } from '../accessibility/settings'
import { useAuth } from '../context/AuthContext'
import { getBackDepth, goBack, runBeforeSignOut, subscribeBack } from '../navigation/backStack'
import '../accessibility/accessibility.css'

const TOGGLES = [
  { key: 'contrast', label: 'تباين عالٍ', hint: 'ألوان وكتابة أوضح' },
  { key: 'targets', label: 'أزرار وحقول أكبر', hint: 'ضغط أسهل بالإصبع' },
  { key: 'spacing', label: 'مسافات أوسع بين الأسطر', hint: 'قراءة أريح للنصوص' },
  { key: 'focus', label: 'إبراز الأزرار والحقول', hint: 'إطار واضح حول كل عنصر قابل للضغط' },
  { key: 'motion', label: 'إيقاف الحركة', hint: 'من غير أي تأثيرات متحركة' },
]

const toAr = n => Number(n).toLocaleString('ar-EG')

function UniversalAccessIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="7.3" r="1.2" fill="currentColor" stroke="none" />
      <path d="M6.8 10.2c3.4 1 6.6 1 10.4 0" />
      <path d="M12 10.6v3.4" />
      <path d="M12 14l-2.4 4.6M12 14l2.4 4.6" />
    </svg>
  )
}

export default function AccessibilityButton() {
  const [open, setOpen] = useState(false)
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const depth = useSyncExternalStore(subscribeBack, getBackDepth)   // > 0 = inside an inner screen
  const [confirmOut, setConfirmOut] = useState(false)
  const [s, setS] = useState(loadSettings)
  const [pos, setPos] = useState(loadPos)       // parked position
  const [dragXY, setDragXY] = useState(null)    // live position while dragging
  const drag = useRef(null)
  const justDragged = useRef(false)
  const fabRef = useRef(null)
  const closeRef = useRef(null)
  const panelRef = useRef(null)

  // Apply + remember every change.
  useEffect(() => { applySettings(s); saveSettings(s) }, [s])

  // Esc closes, Tab stays inside the panel, focus goes back to the button.
  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = e => {
      if (e.key === 'Escape') { setOpen(false); return }
      if (e.key !== 'Tab' || !panelRef.current) return
      const items = [...panelRef.current.querySelectorAll('button:not([disabled])')]
      if (!items.length) return
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    const fab = fabRef.current
    return () => { document.removeEventListener('keydown', onKey); fab?.focus() }
  }, [open])

  // Keep the button just above any fixed bottom bar (e.g. save / close shift),
  // at any text size, so it never covers those buttons.
  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    let raf = 0
    const measure = () => {
      raf = 0
      let h = 0
      for (const el of root.querySelectorAll('[style*="position: fixed"]')) {
        const cs = getComputedStyle(el)
        if (cs.position === 'fixed' && cs.bottom === '0px') h = Math.max(h, el.getBoundingClientRect().height)
      }
      document.documentElement.style.setProperty('--a11y-fab-bottom', (h ? h + 12 : 16) + 'px')
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure) }
    const mo = new MutationObserver(schedule)
    mo.observe(root, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    schedule()
    return () => { mo.disconnect(); window.removeEventListener('resize', schedule); if (raf) cancelAnimationFrame(raf) }
  }, [s.zoom])

  // Drag the button anywhere; on release it snaps to the nearest side edge.
  const SIZE = 48
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  const onPointerDown = e => {
    const r = fabRef.current.getBoundingClientRect()
    drag.current = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = e => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 8) return
    d.moved = true
    setDragXY({
      x: clamp(d.ox + dx, 4, window.innerWidth - SIZE - 4),
      y: clamp(d.oy + dy, 4, window.innerHeight - SIZE - 4),
    })
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (!d?.moved || !dragXY) return
    const next = {
      side: dragXY.x + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right',
      bottom: Math.round(window.innerHeight - dragXY.y - SIZE),
    }
    setPos(next); savePos(next); setDragXY(null)
    justDragged.current = true
    setTimeout(() => { justDragged.current = false }, 0)
  }
  const baseBottom = `min(max(var(--a11y-fab-bottom, 16px), ${pos.bottom}px), calc(100dvh - 64px))`
  const fabStyle = dragXY
    ? { left: dragXY.x, top: dragXY.y, right: 'auto', bottom: 'auto' }
    : { bottom: `calc(${baseBottom} + env(safe-area-inset-bottom, 0px))` }
  // The quick "رجوع" pill rides just above the button.
  const pillStyle = dragXY
    ? { left: dragXY.x, top: Math.max(4, dragXY.y - 54), right: 'auto', bottom: 'auto' }
    : { bottom: `calc(${baseBottom} + 54px + env(safe-area-inset-bottom, 0px))` }
  const onRight = pos.side === 'right' && !dragXY

  // Two taps to log out (guards against accidents). Saves any open work first.
  const onSignOut = async () => {
    if (!confirmOut) { setConfirmOut(true); setTimeout(() => setConfirmOut(false), 4000); return }
    setOpen(false); setConfirmOut(false)
    await runBeforeSignOut()
    await signOut()
  }

  const setZoom = z => setS(p => ({ ...p, zoom: Math.min(ZOOM_LEVELS.length - 1, Math.max(0, z)) }))
  const toggle = key => setS(p => ({ ...p, [key]: !p[key] }))
  const isDefault = JSON.stringify(s) === JSON.stringify(DEFAULTS)

  return createPortal(
    <>
      <button
        ref={fabRef} type="button"
        className={'a11y-fab' + (onRight ? ' a11y-fab--right' : '')}
        style={fabStyle}
        aria-label="تسهيل الاستخدام" aria-haspopup="dialog"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onClick={() => { if (!justDragged.current) setOpen(true) }}>
        <UniversalAccessIcon />
      </button>

      {depth > 0 && (
        <button type="button" className={'a11y-pill' + (onRight ? ' a11y-pill--right' : '')} style={pillStyle}
          aria-label="رجوع للشاشة السابقة" onClick={goBack}>
          <span aria-hidden="true">→</span> رجوع
        </button>
      )}

      {open && (
        <div className="a11y-backdrop" onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div ref={panelRef} className="a11y-panel" role="dialog" aria-modal="true" aria-labelledby="a11y-title">
            <div className="a11y-head">
              <h2 id="a11y-title" className="a11y-title">تسهيل الاستخدام</h2>
              <button ref={closeRef} type="button" className="a11y-close" aria-label="إغلاق" onClick={() => setOpen(false)}>✕</button>
            </div>
            <p className="a11y-sub">تنقّل سريع وخيارات عرض على حسب راحتك، وبتتحفظ على جهازك.</p>

            <div className="a11y-section">تنقّل سريع</div>
            {depth > 0 && (
              <button type="button" className="a11y-nav a11y-nav--primary" onClick={() => { setOpen(false); goBack() }}>
                <span aria-hidden="true">→</span> رجوع للشاشة السابقة
              </button>
            )}
            {user && (
              <button type="button" className="a11y-nav a11y-nav--plain" onClick={() => { setOpen(false); navigate('/change-password') }}>
                تغيير كلمة السر
              </button>
            )}
            {user && (
              <button type="button" className={'a11y-nav a11y-nav--danger' + (confirmOut ? ' a11y-nav--confirm' : '')} onClick={onSignOut}>
                {confirmOut ? 'اضغط تاني لتأكيد الخروج' : 'تسجيل الخروج'}
              </button>
            )}
            {depth === 0 && !user && <p className="a11y-note" style={{ textAlign: 'right', marginTop: 0 }}>سجّل دخولك علشان تظهر أزرار التنقّل.</p>}

            <div className="a11y-section">حجم الخط والعناصر</div>
            <div className="a11y-size">
              <button type="button" aria-label="تصغير" disabled={s.zoom === 0} onClick={() => setZoom(s.zoom - 1)}>−</button>
              <div className="a11y-size-mid" aria-live="polite">
                <div className="a11y-size-value">{toAr(Math.round(ZOOM_LEVELS[s.zoom] * 100))}٪</div>
                <div className="a11y-dots" aria-hidden="true">
                  {ZOOM_LEVELS.map((_, i) => <i key={i} className={i <= s.zoom ? 'on' : ''} />)}
                </div>
              </div>
              <button type="button" aria-label="تكبير" disabled={s.zoom === ZOOM_LEVELS.length - 1} onClick={() => setZoom(s.zoom + 1)}>+</button>
            </div>

            <div className="a11y-section">خيارات العرض</div>
            {TOGGLES.map(t => (
              <button key={t.key} type="button" role="switch" aria-checked={s[t.key]} className="a11y-row" onClick={() => toggle(t.key)}>
                <span>{t.label}<small>{t.hint}</small></span>
                <span className="a11y-switch" aria-hidden="true" />
              </button>
            ))}

            <button type="button" className="a11y-reset" onClick={() => setS({ ...DEFAULTS })} disabled={isDefault} style={isDefault ? { opacity: 0.5 } : undefined}>
              إعادة الضبط للوضع الافتراضي
            </button>
            <p className="a11y-note">تقدر تسحب زرار تسهيل الاستخدام وتحطه في المكان اللي يريحك.</p>
          </div>
        </div>
      )}
    </>,
    document.body,
  )
}
