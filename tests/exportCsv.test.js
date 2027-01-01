import test from 'node:test'
import assert from 'node:assert/strict'
import { escapeCsvCell, buildShiftsCsv } from '../src/utils/exportCsv.js'

test('escapeCsvCell handles nulls, quotes, commas, newlines', () => {
  assert.equal(escapeCsvCell(null), '')
  assert.equal(escapeCsvCell(undefined), '')
  assert.equal(escapeCsvCell('أحمد علي'), 'أحمد علي')
  assert.equal(escapeCsvCell('a,b'), '"a,b"')
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""')
  assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"')
})

test('escapeCsvCell neutralizes formula injection but preserves plain negative numbers', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)")
  assert.equal(escapeCsvCell('+cmd|calc'), "'+cmd|calc")
  assert.equal(escapeCsvCell('-1+1'), "'-1+1")
  assert.equal(escapeCsvCell('@evil'), "'@evil")
  assert.equal(escapeCsvCell(-125), '-125')
  assert.equal(escapeCsvCell('-10.5'), '-10.5')
  assert.equal(escapeCsvCell('0'), '0')
})

test('buildShiftsCsv prepends UTF-8 BOM and formats Arabic headers and rows', () => {
  const csv = buildShiftsCsv([
    {
      date: '2027-01-01',
      shift_number: 2,
      employee_name: 'محمد أحمد',
      status: 'closed',
      start_time: '2027-01-01T08:00:00Z',
      end_time: '2027-01-01T16:10:00Z',
      closed_by_name: '=HACK',
      net_profit: -45.5,
      transfers_completed_count: 3,
      transfers_completed_total: 1500,
    },
  ])

  assert.equal(csv.startsWith('\uFEFF'), true)
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines.length, 2)
  assert.equal(
    lines[0],
    'التاريخ,رقم الوردية,الموظف,الحالة,وقت البداية,وقت النهاية,أغلقها,صافي الربح,عدد التحويلات المكتملة,إجمالي التحويلات المكتملة'
  )
  assert.equal(lines[1], '2027-01-01,2,محمد أحمد,مغلقة,10:00,18:10,\'=HACK,-45.5,3,1500')
})
