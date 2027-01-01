import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeDigits,
  extractAmount,
  extractServiceFee,
  extractPhone,
  extractTransactionRef,
  detectNetwork,
  isTrustedSender,
  classifySms,
} from '../src/smsParser.js'

test('normalizeDigits converts Arabic-Indic digits to Western', () => {
  assert.equal(normalizeDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789')
  assert.equal(normalizeDigits('تم استلام ١٠ ج'), 'تم استلام 10 ج')
  assert.equal(normalizeDigits(''), '')
})

test('extractAmount supports short Arabic ج, جنيه, ج.م, EGP, LE and avoids false matches', () => {
  assert.equal(extractAmount('تم استلام ١٠ ج'), 10)
  assert.equal(extractAmount('تم تحويل 250 ج.م بنجاح'), 250)
  assert.equal(extractAmount('تم تحويل 250 ج.م.'), 250)
  assert.equal(extractAmount('10.5 جنيه'), 10.5)
  assert.equal(extractAmount('EGP 250.75 transferred'), 250.75)
  assert.equal(extractAmount('LE 99'), 99)
  assert.equal(extractAmount('لديك عرض 10 جديد على الخط'), null)
  assert.equal(extractAmount('رسالة بدون مبلغ'), null)
})

test('extractServiceFee extracts fee or returns 0', () => {
  assert.equal(extractServiceFee('تم تحويل 100 جنيه مصاريف الخدمة 1.5 جنيه'), 1.5)
  assert.equal(extractServiceFee('رسوم الخدمة ٢ جنيه'), 2)
  assert.equal(extractServiceFee('تم استلام 50 جنيه'), 0)
})

test('extractPhone extracts Egyptian mobile number', () => {
  assert.equal(extractPhone('تم استلام 100 جنيه من ٠١٠١٢٣٤٥٦٧٨'), '01012345678')
  assert.equal(extractPhone('no phone here'), null)
})

test('extractTransactionRef extracts Arabic and English reference IDs', () => {
  assert.equal(extractTransactionRef('رقم العملية: 987654321'), '987654321')
  assert.equal(extractTransactionRef('TXN: ABC12345 completed'), 'ABC12345')
  assert.equal(extractTransactionRef('Ref: 551122'), '551122')
  assert.equal(extractTransactionRef('بدون مرجع'), null)
})

test('detectNetwork identifies all 4 Egyptian carriers', () => {
  assert.equal(detectNetwork('VodafoneCash'), 'vodafone')
  assert.equal(detectNetwork('فودافون كاش'), 'vodafone')
  assert.equal(detectNetwork('EtisalatCash'), 'etisalat')
  assert.equal(detectNetwork('e& cash'), 'etisalat')
  assert.equal(detectNetwork('Orange Cash'), 'orange')
  assert.equal(detectNetwork('WE Pay'), 'we')
  assert.equal(detectNetwork('01012345678'), null)
})

test('isTrustedSender trusts official carrier IDs and blocks personal phone numbers', () => {
  assert.equal(isTrustedSender('VodafoneCash'), true)
  assert.equal(isTrustedSender('Etisalat'), true)
  assert.equal(isTrustedSender('أورنج كاش'), true)
  assert.equal(isTrustedSender('WEPay'), true)
  assert.equal(isTrustedSender('01012345678'), false)
  assert.equal(isTrustedSender('+201012345678'), false)
  assert.equal(isTrustedSender('RandomSender'), false)
  assert.equal(isTrustedSender(''), false)
})

test('classifySms prioritizes cashback over transfer_received and handles all categories', () => {
  assert.equal(classifySms('تم استلام 20 جنيه كاش باك على محفظتك'), 'cashback')
  assert.equal(classifySms('تم إضافة مكافأة 15 جنيه'), 'cashback')
  assert.equal(classifySms('You received 10 EGP cashback'), 'cashback')
  assert.equal(classifySms('تم تحويل 50 جنيه إلى 01012345678 رصيدك الحالي 450 جنيه'), 'transfer_sent')
  assert.equal(classifySms('تم استلام 100 جنيه من 01012345678 رصيدك الحالي 550 جنيه'), 'transfer_received')
  assert.equal(classifySms('رصيدك الحالي 500 جنيه'), 'balance')
  assert.equal(classifySms('مرحبا بك في الخدمة'), 'unknown')
  assert.equal(classifySms(''), 'unknown')
})
