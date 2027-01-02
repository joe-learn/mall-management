import { CloseIcon } from './AuthIcons'

const META = {
  success: {
    title: 'تم بنجاح',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M8.5 12.2l2.4 2.4 4.8-5" />
      </svg>
    ),
  },
  danger: {
    title: 'تنبيه أمني',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z" />
        <path d="M12 8.5v4" />
        <circle cx="12" cy="15.8" r="0.7" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  warning: {
    title: 'تنبيه',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.3 4.3L2.6 18a2 2 0 001.7 3h15.4a2 2 0 001.7-3L13.7 4.3a2 2 0 00-3.4 0z" />
        <path d="M12 9.5v4" />
        <circle cx="12" cy="16.8" r="0.7" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  info: {
    title: 'إشعار',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 11v5.5" />
        <circle cx="12" cy="7.8" r="0.75" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
}

const LEADING_EMOJI_RE = /^(?:(?:✅|⚠|ℹ|🚨|💰|💵|💾|📥|🔄)\uFE0F?\s*)+/u

function cleanMessage(text) {
  const raw = String(text ?? '').trim()
  const cleaned = raw.replace(LEADING_EMOJI_RE, '').trim()
  return cleaned || raw
}

export default function ToastStack({ notifications, onDismiss }) {
  if (!notifications || notifications.length === 0) return null

  return (
    <div className="toast-stack" aria-live="polite">
      {notifications.map(n => {
        const type = META[n.type] ? n.type : 'info'
        const meta = META[type]
        const ttl = Number(n.ttl) > 0 ? Number(n.ttl) : 3500
        return (
          <div
            key={n.key || n.id}
            className={`toast-item toast-item--${type}`}
            role={type === 'danger' ? 'alert' : 'status'}
          >
            <div className="toast-icon">{meta.icon}</div>
            <div className="toast-body">
              <div className="toast-title">{meta.title}</div>
              <div className="toast-msg">{cleanMessage(n.message)}</div>
            </div>
            <button
              type="button"
              className="toast-close"
              onClick={() => onDismiss(n.id)}
              aria-label="إغلاق الإشعار"
            >
              <CloseIcon />
            </button>
            <span
              className="toast-bar"
              style={{ animationDuration: `${ttl}ms` }}
              aria-hidden="true"
            />
          </div>
        )
      })}
    </div>
  )
}
