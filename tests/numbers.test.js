import test from 'node:test'
import assert from 'node:assert/strict'
import {
  toLatinDigits,
  sanitizeDecimalInput,
  formatNumber,
  calculateCommission,
  formatCommissionRule,
} from '../src/utils/numbers.js'

test('toLatinDigits converts Arabic-Indic and Persian digits to English 0-9', () => {
  assert.equal(toLatinDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789')
  assert.equal(toLatinDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789')
  assert.equal(toLatinDigits('4.58'), '4.58')
  assert.equal(toLatinDigits(null), '')
})

test('sanitizeDecimalInput fixes Arabic screenshot value ٤٬٥٨ and strips invalid chars', () => {
  assert.equal(sanitizeDecimalInput('٤٬٥٨'), '4.58')
  assert.equal(sanitizeDecimalInput('٤٫٥٨'), '4.58')
  assert.equal(sanitizeDecimalInput('١,٢٥٠.٥٠'), '1.25050')
  assert.equal(sanitizeDecimalInput('12.34abc'), '12.34')
  assert.equal(sanitizeDecimalInput('12.3.4'), '12.34')
  assert.equal(sanitizeDecimalInput(''), '')
})

test('formatNumber always outputs English digits', () => {
  assert.equal(formatNumber(1234.567), '1,234.57')
  assert.equal(formatNumber(0), '0')
  assert.equal(formatNumber('bad'), '0')
})

test('calculateCommission handles zero default, fixed amount, percent, minimum, and separate send/receive', () => {
  const unset = {
    send_commission_type: 'percent',
    send_commission_value: 0,
    send_commission_min: 0,
    receive_commission_type: 'percent',
    receive_commission_value: 0,
    receive_commission_min: 0,
  }
  assert.equal(calculateCommission(1000, unset, 'send'), 0)
  assert.equal(calculateCommission(1000, unset, 'receive'), 0)

  const configured = {
    send_commission_type: 'percent',
    send_commission_value: 1,
    send_commission_min: 5,
    receive_commission_type: 'fixed',
    receive_commission_value: 10,
    receive_commission_min: 0,
  }
  assert.equal(calculateCommission(200, configured, 'send'), 5)
  assert.equal(calculateCommission(1000, configured, 'send'), 10)
  assert.equal(calculateCommission(250, configured, 'send'), 5)
  assert.equal(calculateCommission(1555, configured, 'send'), 15.55)
  assert.equal(calculateCommission(200, configured, 'receive'), 10)
  assert.equal(calculateCommission(0, configured, 'send'), 0)

  assert.equal(formatCommissionRule(unset, 'send'), '0 (غير محددة)')
  assert.equal(formatCommissionRule(configured, 'send'), '1% (أدنى 5 ج)')
  assert.equal(formatCommissionRule(configured, 'receive'), '10 ج ثابت')
})
