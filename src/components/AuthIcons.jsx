// Small inline icons for the auth screens (no extra dependency).
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }

export const MailIcon = p => (
  <svg {...base} {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3.5 7.5l8.5 6 8.5-6" /></svg>
)
export const LockIcon = p => (
  <svg {...base} {...p}><rect x="4.5" y="10.5" width="15" height="10" rx="3" /><path d="M8 10.5V8a4 4 0 018 0v2.5" /></svg>
)
export const EyeIcon = p => (
  <svg {...base} {...p}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
)
export const EyeOffIcon = p => (
  <svg {...base} {...p}><path d="M3 3l18 18" /><path d="M10.6 5.1A10.7 10.7 0 0112 5c6.4 0 10 7 10 7a17 17 0 01-3.2 4.1M6.5 6.6C3.6 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1" /><path d="M9.9 9.9a3 3 0 004.2 4.2" /></svg>
)
export const AlertIcon = p => (
  <svg {...base} {...p}><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5" /><circle cx="12" cy="16.5" r=".6" fill="currentColor" /></svg>
)
export const WifiOffIcon = p => (
  <svg {...base} {...p}><path d="M3 3l18 18" /><path d="M5 12.5a10 10 0 015.2-2.7M19 12.5a10 10 0 00-3-2M8.5 16a5 5 0 016.5-.4" /><circle cx="12" cy="19" r=".8" fill="currentColor" /></svg>
)
export const ShieldIcon = p => (
  <svg {...base} {...p}><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z" /><path d="M9 12l2.2 2.2L15.5 10" /></svg>
)
