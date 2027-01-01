// CSV export helpers with UTF-8 BOM (Excel Arabic support)
// and formula-injection protection.

const CSV_HEADERS = [
  'التاريخ',
  'رقم الوردية',
  'الموظف',
  'الحالة',
  'وقت البداية',
  'وقت النهاية',
  'أغلقها',
  'صافي الربح',
  'عدد التحويلات المكتملة',
  'إجمالي التحويلات المكتملة',
]

function isPlainNumber(str) {
  return /^[+-]?\d+(?:\.\d+)?$/.test(str)
}

export function escapeCsvCell(val) {
  if (val === null || val === undefined) return ''
  let str = String(val)
  // Neutralize spreadsheet formula injection while preserving plain numeric values like -125
  if (/^[=+\-@\t\r]/.test(str) && !isPlainNumber(str)) {
    str = "'" + str
  }
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"'
  }
  return str
}

function formatCairoTime(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function buildShiftsCsv(shifts = []) {
  const rows = [CSV_HEADERS.map(escapeCsvCell).join(',')]
  for (const s of shifts) {
    const row = [
      s.date ?? '',
      s.shift_number ?? 1,
      s.employee_name ?? s.users?.name ?? '',
      s.status === 'open' ? 'مفتوحة' : 'مغلقة',
      formatCairoTime(s.start_time),
      formatCairoTime(s.end_time),
      s.closed_by_name ?? '',
      s.net_profit ?? 0,
      s.transfers_completed_count ?? 0,
      s.transfers_completed_total ?? 0,
    ]
    rows.push(row.map(escapeCsvCell).join(','))
  }
  return '\uFEFF' + rows.join('\r\n')
}

export function downloadCsv(filename, csvContent) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
