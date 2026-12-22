// "مفتوحة / مغلقة" with a small dot instead of a coloured emoji. Takes the colour of its parent.
export default function StatusLabel({ open }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
      {open ? 'مفتوحة' : 'مغلقة'}
    </span>
  )
}
