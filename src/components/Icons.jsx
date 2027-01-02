// Inline SVG icons used inside the dashboards (replace the emoji so every screen looks the same
// on every phone). They inherit the surrounding text colour and scale with the font size.
const base = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  width: '1.15em', height: '1.15em', style: { verticalAlign: '-0.2em', flex: 'none' },
}
const Svg = ({ style, children, ...p }) => (
  <svg {...base} {...p} style={{ ...base.style, ...style }}>{children}</svg>
)

export const PhoneIcon = (p) => (
  <Svg {...p}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z" /></Svg>
)
export const WalletIcon = (p) => (
  <Svg {...p}><path d="M3 7a2 2 0 012-2h13v4" /><path d="M3 7v10a2 2 0 002 2h14a1 1 0 001-1V10a1 1 0 00-1-1H5a2 2 0 01-2-2z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" /></Svg>
)
export const ArrowUpIcon = (p) => (
  <Svg {...p}><path d="M12 19V5" /><path d="M6 11l6-6 6 6" /></Svg>
)
export const ArrowDownIcon = (p) => (
  <Svg {...p}><path d="M12 5v14" /><path d="M18 13l-6 6-6-6" /></Svg>
)
export const TrashIcon = (p) => (
  <Svg {...p}><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /><path d="M10 11v6M14 11v6" /></Svg>
)
export const CheckCircleIcon = (p) => (
  <Svg {...p}><circle cx="12" cy="12" r="9.5" /><path d="M8 12.5l2.7 2.7L16 9.8" /></Svg>
)

const SunIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
)
const AfternoonSunIcon = (p) => (
  <Svg {...p}>
    <path d="M12 4v2M5.6 6.6l1.4 1.4M18.4 6.6L17 8" />
    <path d="M3 16h18" />
    <path d="M6.5 16a5.5 5.5 0 0111 0" />
    <path d="M7 19.5h10" />
  </Svg>
)
const MoonIcon = (p) => (
  <Svg {...p}>
    <path d="M20.5 14.5A8.5 8.5 0 019.5 3.5a7.5 7.5 0 1011 11z" />
  </Svg>
)

export const GreetingIcon = ({ period, ...props }) => {
  if (period === 'morning') return <SunIcon {...props} />
  if (period === 'afternoon') return <AfternoonSunIcon {...props} />
  return <MoonIcon {...props} />
}
