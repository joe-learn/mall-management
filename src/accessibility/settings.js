// Accessibility settings: stored on the device, applied as classes on <html>
// (see accessibility.css). Everything here is defensive: storage can be blocked
// (private mode, webviews), and the app must still work without it.

const KEY = 'mall-a11y-v1'

// Text-size steps. Applied as CSS `zoom` on #root so the app's px-based inline
// styles scale together (text, buttons, spacing) without breaking the layout.
export const ZOOM_LEVELS = [1, 1.1, 1.2, 1.35]

export const DEFAULTS = {
  zoom: 0,          // index in ZOOM_LEVELS
  dark: false,      // dark mode
  contrast: false,  // high contrast
  targets: false,   // bigger buttons / fields
  spacing: false,   // wider line spacing
  motion: false,    // stop animations
  focus: false,     // highlight interactive elements
}

export function loadSettings() {
  let saved = null
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch { /* storage unavailable or corrupt: use defaults */ }

  const s = { ...DEFAULTS }
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (k === 'zoom') {
        const z = Number(saved.zoom)
        if (Number.isInteger(z) && z >= 0 && z < ZOOM_LEVELS.length) s.zoom = z
      } else if (typeof saved[k] === 'boolean') {
        s[k] = saved[k]
      }
    }
  } else {
    // First visit: respect the device's own "reduce motion" setting.
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) s.motion = true
    } catch { /* ignore */ }
  }
  return s
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ }
}

// Where the user parked the floating button: which edge, and how far from the bottom.
const POS_KEY = 'mall-a11y-pos-v1'
export function loadPos() {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null')
    if (p && (p.side === 'left' || p.side === 'right') && Number.isFinite(p.bottom)) return p
  } catch { /* ignore */ }
  return { side: 'left', bottom: 0 }
}
export function savePos(p) {
  try { localStorage.setItem(POS_KEY, JSON.stringify(p)) } catch { /* ignore */ }
}

export function applySettings(s) {
  const html = document.documentElement
  html.classList.toggle('a11y-zoomed', s.zoom > 0)
  html.style.setProperty('--a11y-zoom', String(ZOOM_LEVELS[s.zoom] ?? 1))
  html.classList.toggle('a11y-dark', s.dark)
  html.classList.toggle('a11y-contrast', s.contrast)
  html.classList.toggle('a11y-targets', s.targets)
  html.classList.toggle('a11y-spacing', s.spacing)
  html.classList.toggle('a11y-motion', s.motion)
  html.classList.toggle('a11y-focus', s.focus)
  // Mobile browsers tint the address bar with this colour.
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', s.dark ? '#f0f4ff' : '#0f172a')
}
