import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeDigits,
  roundMoney,
  extractAmount,
  extractBalanceAmount,
  extractServiceFee,
  extractPhone,
  extractTransactionRef,
  detectNetwork,
  getNetworkFromSim,
  isTrustedSender,
  classifySms,
  computeWalletBalanceUpdate,
  resolveTargetWalletIndex,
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

test('handles real VF-Cash balance SMS from screenshot', () => {
  const sender = 'VF-Cash'
  const body = 'رصيد حسابك في فودافون كاش الحالي 4.58 جنيه.\nتاريخ العملية: 17:10 27-01-01'
  assert.equal(isTrustedSender(sender), true)
  assert.equal(detectNetwork(sender), 'vodafone')
  assert.equal(classifySms(body), 'balance')
  assert.equal(extractBalanceAmount(body), 4.58)
})

test('extractBalanceAmount parses real USSD dialog without grabbing menu digit or loading text', () => {
  const ussdDialog = 'إرسال التعليمات\nرصيد حسابك في فودافون كاش الحالي 4.58 جنيه\nلاستخدام محفظتك دوس 1\nإلغاء\nإرسال'
  assert.equal(extractBalanceAmount(ussdDialog), 4.58)
  assert.equal(extractBalanceAmount('تشغيل USSD...'), null)
  assert.equal(extractBalanceAmount(''), null)
})

test('extractBalanceAmount allows zero while extractAmount rejects zero by default', () => {
  const zeroBody = 'رصيد حسابك في فودافون كاش الحالي 0 جنيه.'
  assert.equal(extractBalanceAmount(zeroBody), 0)
  assert.equal(extractAmount(zeroBody, { allowZero: true }), 0)
  assert.equal(extractAmount(zeroBody), null)
})

test('isTrustedSender strictly rejects spoofed senders and digits', () => {
  assert.equal(isTrustedSender('VF-Cash'), true)
  assert.equal(isTrustedSender('VodafoneCash'), true)
  assert.equal(isTrustedSender('Fake-VF-Cash'), false)
  assert.equal(isTrustedSender('VF-Cash1'), false)
  assert.equal(isTrustedSender('VF-Cash-EG'), false)
  assert.equal(isTrustedSender('010Vodafone'), false)
  assert.equal(isTrustedSender('01068012917'), false)
  assert.equal(isTrustedSender('+201068012917'), false)
  assert.equal(isTrustedSender('MyOrange'), false)
  assert.equal(isTrustedSender('Etisalat123'), false)
})

test('classifySms treats telecom promo messages as cashback instead of transfer_received', () => {
  assert.equal(classifySms('تم إضافة 50 جنيه رصيد مجاني على باقة فليكس'), 'cashback')
})

test('computeWalletBalanceUpdate handles first-time opening, transfers, subsequent balance, and float precision', () => {
  const fresh = { wallet_name: 'محفظة 1', opening: '', closing: '' }

  const init = computeWalletBalanceUpdate(fresh, { type: 'balance_set', amount: 4.58 })
  assert.equal(init.setOpening, true)
  assert.deepEqual(init.nextWallet, { wallet_name: 'محفظة 1', opening: '4.58', closing: '4.58' })

  const recv = computeWalletBalanceUpdate(init.nextWallet, { type: 'transfer_received', amount: 100 })
  assert.equal(recv.setOpening, false)
  assert.deepEqual(recv.nextWallet, { wallet_name: 'محفظة 1', opening: '4.58', closing: '104.58' })

  const sent = computeWalletBalanceUpdate(recv.nextWallet, { type: 'transfer_sent', amount: 50, serviceFee: 1 })
  assert.equal(sent.setOpening, false)
  assert.deepEqual(sent.nextWallet, { wallet_name: 'محفظة 1', opening: '4.58', closing: '53.58' })

  const secondBal = computeWalletBalanceUpdate(sent.nextWallet, { type: 'balance_set', amount: 53.58 })
  assert.equal(secondBal.setOpening, false)
  assert.deepEqual(secondBal.nextWallet, { wallet_name: 'محفظة 1', opening: '4.58', closing: '53.58' })

  const reloadedNoOpening = { wallet_name: 'محفظة 1', opening: '', closing: '500' }
  const afterReload = computeWalletBalanceUpdate(reloadedNoOpening, { type: 'balance_set', amount: 500 })
  assert.equal(afterReload.setOpening, false)
  assert.deepEqual(afterReload.nextWallet, { wallet_name: 'محفظة 1', opening: '', closing: '500' })

  assert.equal(roundMoney(4.58 + 0.1), 4.68)
  assert.equal(roundMoney(53.58 - 4.58), 49)
  assert.equal(getNetworkFromSim('01068012917'), 'vodafone')
  assert.equal(getNetworkFromSim('01112345678'), 'etisalat')
  assert.equal(getNetworkFromSim('01212345678'), 'orange')
  assert.equal(getNetworkFromSim('01512345678'), 'we')
})

test('resolveTargetWalletIndex routes by pending inquiry, matching carrier, mismatch protection, and empty fallback', () => {
  const now = 1_000_000
  const sims = ['01068012917', '', '', '', '']

  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 1,
      simNumber: '',
      network: 'vodafone',
      sims,
      pendingBalanceCheck: { walletIndex: 0, at: now - 5000 },
      isBalance: true,
      now,
    }),
    { index: 0, mismatch: false }
  )

  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 1,
      simNumber: '',
      network: 'vodafone',
      sims,
      isBalance: true,
      now,
    }),
    { index: 0, mismatch: false }
  )

  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 0,
      simNumber: '01068012917',
      network: 'etisalat',
      sims: ['01068012917'],
      isBalance: true,
      now,
    }),
    { index: null, mismatch: true }
  )

  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 2,
      simNumber: '',
      network: 'vodafone',
      sims: ['', '', '', '', ''],
      isBalance: true,
      now,
    }),
    { index: 2, mismatch: false }
  )
})

test('resolveTargetWalletIndex handles 10-slot swapped physical dual-SIM routing without corrupting removed wallets', () => {
  const now = 2_000_000
  const sims = [
    '01011111111', // slot 0: removed Vodafone
    '01111111111', // slot 1: removed Etisalat
    '01022222222', // slot 2: active Vodafone in tray 0 (SIM 1)
    '', '',
    '01033333333', // slot 5 (محفظة 6): active Vodafone in tray 1 (SIM 2)
    '', '', '', '',
  ]
  const physicalSlots = [null, null, 0, null, null, 1, null, null, null, null]

  // SMS arrives on physical tray 0 (SIM 1) -> must route to محفظة 3 (index 2), NOT removed محفظة 1 (index 0)
  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 0,
      simNumber: '01011111111',
      network: 'vodafone',
      sims,
      physicalSlots,
      isBalance: false,
      now,
    }),
    { index: 2, mismatch: false }
  )

  // SMS arrives on physical tray 1 (SIM 2) -> must route to محفظة 6 (index 5)
  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 1,
      simNumber: '',
      network: 'vodafone',
      sims,
      physicalSlots,
      isBalance: true,
      now,
    }),
    { index: 5, mismatch: false }
  )

  // Etisalat SMS while only two Vodafone SIMs are inserted -> mismatch (do NOT touch removed Etisalat wallet!)
  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 0,
      simNumber: '',
      network: 'etisalat',
      sims,
      physicalSlots,
      isBalance: true,
      now,
    }),
    { index: null, mismatch: true }
  )

  // Stale exact simNumber & walletSlot matching removed Etisalat wallet (slot 1) -> STILL blocked!
  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 1,
      simNumber: '01111111111',
      network: 'etisalat',
      sims: ['01011111111', '01111111111', '01022222222', '', ''],
      physicalSlots: [null, null, 0, null, null],
      isBalance: true,
      now,
    }),
    { index: null, mismatch: true }
  )

  // Stale pending balance inquiry on removed Vodafone wallet (slot 0) -> rejected in favor of active tray 0 (slot 2)
  assert.deepEqual(
    resolveTargetWalletIndex({
      walletSlot: 0,
      simNumber: '',
      network: 'vodafone',
      sims,
      physicalSlots,
      pendingBalanceCheck: { walletIndex: 0, at: now - 5000 },
      isBalance: true,
      now,
    }),
    { index: 2, mismatch: false }
  )
})
