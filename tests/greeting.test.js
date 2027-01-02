import test from 'node:test'
import assert from 'node:assert/strict'
import { getTimeGreeting, formatPersonalGreeting } from '../src/utils/greeting.js'

test('getTimeGreeting returns morning for 05:00-11:59', () => {
  const res = getTimeGreeting(new Date(2027, 0, 2, 8, 0))
  assert.equal(res.period, 'morning')
  assert.equal(res.greeting, 'صباح الخير')
  assert.ok(res.wish.length > 0)
})

test('getTimeGreeting returns afternoon for 12:00-16:59', () => {
  const res = getTimeGreeting(new Date(2027, 0, 2, 14, 0))
  assert.equal(res.period, 'afternoon')
  assert.equal(res.greeting, 'نهارك سعيد')
  assert.ok(res.wish.length > 0)
})

test('getTimeGreeting returns evening for 17:00-23:59', () => {
  const res = getTimeGreeting(new Date(2027, 0, 2, 20, 0))
  assert.equal(res.period, 'evening')
  assert.equal(res.greeting, 'مساء الخير')
  assert.ok(res.wish.length > 0)
})

test('getTimeGreeting returns evening for late night 00:00-04:59', () => {
  const res = getTimeGreeting(new Date(2027, 0, 2, 2, 0))
  assert.equal(res.period, 'evening')
  assert.equal(res.greeting, 'مساء الخير')
})

test('formatPersonalGreeting formats greeting with and without name', () => {
  const withName = formatPersonalGreeting('  أحمد علي  ', new Date(2027, 0, 2, 9, 30))
  assert.equal(withName.text, 'صباح الخير، أحمد علي')
  assert.equal(withName.period, 'morning')

  const withoutName = formatPersonalGreeting('   ', new Date(2027, 0, 2, 21, 0))
  assert.equal(withoutName.text, 'مساء الخير')
  assert.equal(withoutName.period, 'evening')
})
