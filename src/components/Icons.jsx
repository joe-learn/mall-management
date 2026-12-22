// Inline SVG icons used inside the dashboards (replace the emoji so every screen looks the same
// on every phone). They inherit the surrounding text colour and scale with the font size.
const base = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  width: '1.15em', height: '1.15em', style: { verticalAlign: '-0.2em', flex: 'none' },
}
const make = children => ({ style, ...p }) => (
  <svg {...base} {...p} style={{ ...base.style, ...style }}>{children}</svg>
)

export const PhoneIcon = make(<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z" />)
export const WalletIcon = make(<><path d="M3 7a2 2 0 012-2h13v4" /><path d="M3 7v10a2 2 0 002 2h14a1 1 0 001-1V10a1 1 0 00-1-1H5a2 2 0 01-2-2z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" /></>)
export const ArrowUpIcon = make(<><path d="M12 19V5" /><path d="M6 11l6-6 6 6" /></>)
export const ArrowDownIcon = make(<><path d="M12 5v14" /><path d="M18 13l-6 6-6-6" /></>)
export const TrashIcon = make(<><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /><path d="M10 11v6M14 11v6" /></>)
export const CheckCircleIcon = make(<><circle cx="12" cy="12" r="9.5" /><path d="M8 12.5l2.7 2.7L16 9.8" /></>)
