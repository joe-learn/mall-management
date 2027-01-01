// ============================================================
// Pure SMS parsing & classification utilities
// ============================================================

// --- Arabic ↔ Western digit normalization ---
export function normalizeDigits(str) {
  if (!str) return ''
  return str.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
}

// --- Round currency values to 2 decimal places (prevents JS float drift) ---
export function roundMoney(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0
  const rounded = Math.round(num * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

// --- Extract amount from SMS body ---
export function extractAmount(body, { allowZero = false } = {}) {
  if (!body) return null
  const normalized = normalizeDigits(body)
  // Match "EGP 10.5", "10.5 جنيه", "50 ج.م", "١٠ ج" (without matching words like "جديد")
  const pattern = /(?:EGP|ج\.?م\.?|جنيه|LE)\s*([0-9]+(?:[.,][0-9]+)?)|([0-9]+(?:[.,][0-9]+)?)\s*(?:EGP|ج\.?م\.?|جنيه|LE|ج(?=\s|$|[.,،!؟]))/i
  const match = normalized.match(pattern)
  if (!match) return null
  const raw = (match[1] || match[2]).replace(',', '.')
  const amount = parseFloat(raw)
  if (Number.isNaN(amount)) return null
  return (allowZero ? amount >= 0 : amount > 0) ? roundMoney(amount) : null
}

// --- Extract balance amount from SMS or USSD balance inquiry response ---
export function extractBalanceAmount(text) {
  if (!text) return null
  const direct = extractAmount(text, { allowZero: true })
  if (direct !== null) return direct

  const normalized = normalizeDigits(text)
  const balancePattern = /(?:رصيد\s+حسابك|رصيد\s+محفظتك|رصيدك(?:\s+الحالي)?|الرصيد\s+(?:الحالي|المتاح)|(?:current|available|wallet)\s+balance|balance\s*(?:is|:))[^0-9\n]{0,40}?([0-9]+(?:[.,][0-9]+)?)/i
  const match = normalized.match(balancePattern)
  if (!match) return null
  const amount = parseFloat(match[1].replace(',', '.'))
  if (!Number.isFinite(amount) || amount < 0) return null
  return roundMoney(amount)
}

// --- Extract service fee from SMS body ---
export function extractServiceFee(body) {
  const normalized = normalizeDigits(body)
  const pattern = /(?:مصاريف الخدمة|رسوم الخدمة)\s*([0-9]+(?:[.,][0-9]+)?)/i
  const match = normalized.match(pattern)
  if (!match) return 0
  const raw = match[1].replace(',', '.')
  return parseFloat(raw) || 0
}

// --- Extract phone number from SMS body ---
export function extractPhone(body) {
  const normalized = normalizeDigits(body)
  const match = normalized.match(/(01[0-9]{9})/)
  return match ? match[1] : null
}

// --- Extract transaction reference from SMS body ---
export function extractTransactionRef(body) {
  const normalized = normalizeDigits(body)
  // Common patterns: "رقم العملية: 12345", "TXN 12345", "Ref: ABC123"
  const patterns = [
    /(?:رقم العملية|رقم المرجع|TXN|Ref|Transaction|Reference)[\s:]*([A-Za-z0-9]+)/i,
    /(?:رقم)\s*[:]\s*([0-9]+)/,
  ]
  for (const p of patterns) {
    const match = normalized.match(p)
    if (match) return match[1]
  }
  return null
}

// --- Detect network from Egyptian SIM phone number prefix ---
export function getNetworkFromSim(sim) {
  if (!sim) return null
  const clean = normalizeDigits(sim).replace(/\s/g, '')
  const prefix = clean.substring(0, 3)
  if (prefix === '010') return 'vodafone'
  if (prefix === '011') return 'etisalat'
  if (prefix === '012') return 'orange'
  if (prefix === '015') return 'we'
  return null
}

// --- Detect network from sender string ---
export function detectNetwork(sender) {
  if (!sender) return null
  const s = normalizeDigits(sender).toLowerCase()
  if (s.includes('vodafone') || s.includes('vf-cash') || s.includes('vfcash') || s.includes('vf cash') || s.includes('vf') || s.includes('فودافون')) return 'vodafone'
  if (s.includes('etisalat') || s.includes('e&') || s.includes('اتصالات') || s.includes('eand') || s.includes('e-money')) return 'etisalat'
  if (s.includes('orange') || s.includes('أورنج') || s.includes('اورنج')) return 'orange'
  if (s.includes('we') || s.includes('telecom') || s.includes('المصرية')) return 'we'
  return null
}

// --- SECURITY: Strict exact-match allowlist of official carrier sender IDs ---
const TRUSTED_SENDER_IDS = new Set([
  // Vodafone Cash
  'vf-cash', 'vf cash', 'vfcash',
  'vodafonecash', 'vodafone-cash', 'vodafone cash', 'vodafone',
  'فودافون كاش', 'فودافون',
  // Etisalat / e& Cash
  'etisalatcash', 'etisalat-cash', 'etisalat cash', 'etisalat',
  'e&cash', 'e& cash', 'e&-cash', 'e&money', 'e& money', 'e&',
  'eandcash', 'eand cash', 'e-money',
  'اتصالات كاش', 'اتصالات',
  // Orange Cash
  'orangecash', 'orange-cash', 'orange cash',
  'orangemoney', 'orange money', 'orange',
  'أورنج كاش', 'اورنج كاش', 'أورنج', 'اورنج',
  // WE Cash / Pay
  'wepay', 'we-pay', 'we pay',
  'wecash', 'we-cash', 'we cash', 'we',
  'وي كاش', 'وي باي', 'المصرية للاتصالات',
])

// --- SECURITY: Check if SMS sender is a trusted carrier gateway ---
// Personal phone numbers and any sender containing digits or spoofing prefixes/suffixes are NOT trusted.
export function isTrustedSender(sender) {
  if (!sender) return false
  const s = normalizeDigits(sender).toLowerCase().trim().replace(/\s+/g, ' ')
  if (!s || /[0-9]/.test(s)) return false
  return TRUSTED_SENDER_IDS.has(s)
}

// --- Classify SMS body into a category ---
export function classifySms(body) {
  if (!body) return 'unknown'
  const lower = body.toLowerCase()
  const arabic = body

  // Cashback & telecom promo keywords — check FIRST (these often contain "تم استلام" / "تم إضافة" too)
  const cashbackKeywords = [
    'كاش باك', 'cashback', 'cash back', 'مكافأة', 'مكافاة',
    'bonus', 'reward', 'هدية', 'عرض',
    'رصيد مجاني', 'رصيد إضافي', 'رصيد اضافي',
    'فليكس', 'ميجابايت', 'وحدات',
  ]
  for (const kw of cashbackKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'cashback'
  }

  // Transfer sent keywords — check SECOND (these messages also contain balance info)
  const sentKeywords = [
    'تم تحويل', 'تم ارسال', 'تم إرسال', 'تم الارسال', 'تم الإرسال',
    'sent', 'transferred', 'تحويل مبلغ',
    'تم خصم', 'تم سحب', 'مصاريف الخدمة',
  ]
  for (const kw of sentKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'transfer_sent'
  }

  // Transfer received keywords — check THIRD (these also contain balance info)
  const receivedKeywords = [
    'تم استلام', 'تم اضافة', 'تم إضافة', 'تم الاستلام',
    'received', 'added', 'ايداع', 'إيداع',
    'الى محفظتك', 'إلى محفظتك', 'تم استقبال',
  ]
  for (const kw of receivedKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'transfer_received'
  }

  // Balance keywords — only pure balance inquiry messages reach here
  const balanceKeywords = [
    'رصيد حسابك', 'رصيد الحساب', 'رصيد المحفظة', 'رصيدك المتاح',
    'رصيدك', 'رصيد محفظتك', 'المتاح', 'الرصيد الحالي',
    'remaining', 'balance', 'available balance', 'current balance', 'wallet balance',
    'رصيدك الحالي', 'الرصيد المتاح',
  ]
  for (const kw of balanceKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'balance'
  }
  if (/رصيد[^\n]{0,40}(?:الحالي|المتاح)/.test(arabic)) return 'balance'

  return 'unknown'
}

// --- Pure wallet balance helpers ---
export function isWalletUninitialized(wallet) {
  const openingEmpty = wallet?.opening === '' || wallet?.opening == null
  const closingEmpty = wallet?.closing === '' || wallet?.closing == null
  return openingEmpty && closingEmpty
}

export function computeWalletBalanceUpdate(wallet, { type, amount, serviceFee = 0 }) {
  const hasClosing = wallet?.closing !== '' && wallet?.closing != null
  const hasOpening = wallet?.opening !== '' && wallet?.opening != null
  const balanceBefore = roundMoney(hasClosing ? Number(wallet.closing) : hasOpening ? Number(wallet.opening) : 0)

  if (type === 'balance_set') {
    const balanceAfter = roundMoney(amount)
    const setOpening = isWalletUninitialized(wallet)
    const nextWallet = setOpening
      ? { ...wallet, opening: String(balanceAfter), closing: String(balanceAfter) }
      : { ...wallet, closing: String(balanceAfter) }
    return { nextWallet, balanceBefore, balanceAfter, setOpening }
  }

  if (type === 'transfer_received') {
    const balanceAfter = roundMoney(balanceBefore + Number(amount || 0))
    return {
      nextWallet: { ...wallet, closing: String(balanceAfter) },
      balanceBefore,
      balanceAfter,
      setOpening: false,
    }
  }

  if (type === 'transfer_sent') {
    const balanceAfter = roundMoney(balanceBefore - Number(amount || 0) - Number(serviceFee || 0))
    return {
      nextWallet: { ...wallet, closing: String(balanceAfter) },
      balanceBefore,
      balanceAfter,
      setOpening: false,
    }
  }

  return { nextWallet: wallet, balanceBefore, balanceAfter: balanceBefore, setOpening: false }
}

// --- Resolve which wallet slot an incoming SMS belongs to ---
export function resolveTargetWalletIndex({
  walletSlot,
  simNumber,
  network,
  sims = [],
  physicalSlots = [],
  pendingBalanceCheck = null,
  isBalance = false,
  now = Date.now(),
}) {
  const cleanSim = (v) => normalizeDigits(v || '').replace(/\s/g, '')
  const isCompatible = (sim) => {
    const simNet = getNetworkFromSim(sim)
    return !network || !simNet || simNet === network
  }
  const inRange = (idx) => typeof idx === 'number' && idx >= 0 && idx < sims.length
  const isActivePhysical = (idx) => physicalSlots[idx] === 0 || physicalSlots[idx] === 1
  const activeIndices = []
  for (let i = 0; i < sims.length; i++) {
    if (isActivePhysical(i) && cleanSim(sims[i])) activeIndices.push(i)
  }
  const hasActivePhysical = activeIndices.length > 0

  // Priority 1: Active pending balance inquiry within 120 seconds matching carrier network
  if (
    isBalance &&
    pendingBalanceCheck &&
    typeof pendingBalanceCheck.walletIndex === 'number' &&
    now - pendingBalanceCheck.at <= 120000 &&
    inRange(pendingBalanceCheck.walletIndex) &&
    (!hasActivePhysical || isActivePhysical(pendingBalanceCheck.walletIndex)) &&
    isCompatible(sims[pendingBalanceCheck.walletIndex])
  ) {
    return { index: pendingBalanceCheck.walletIndex, mismatch: false }
  }

  // Priority 2: Active physical dual-SIM mapping (tray 0 = SIM 1, tray 1 = SIM 2)
  if (walletSlot === 0 || walletSlot === 1) {
    for (let i = 0; i < sims.length; i++) {
      if (physicalSlots[i] === walletSlot && cleanSim(sims[i]) && isCompatible(sims[i])) {
        return { index: i, mismatch: false }
      }
    }
  }

  // Priority 3: Exact SIM number match compatible with sender carrier
  // When active physical SIMs are configured, never route back to an archived/removed wallet.
  const cleanedIncomingSim = cleanSim(simNumber)
  if (cleanedIncomingSim) {
    let firstMatch = null
    for (let i = 0; i < sims.length; i++) {
      if (cleanSim(sims[i]) === cleanedIncomingSim && isCompatible(sims[i])) {
        if (isActivePhysical(i)) return { index: i, mismatch: false }
        if (!hasActivePhysical && firstMatch === null) firstMatch = i
      }
    }
    if (firstMatch !== null) return { index: firstMatch, mismatch: false }
  }

  // Priority 4: Active inserted SIMs matching the sender carrier network
  // (Prevents an SMS on a newly swapped SIM from corrupting a removed wallet of the same carrier)
  if (hasActivePhysical && network) {
    const activeMatches = activeIndices.filter(i => getNetworkFromSim(sims[i]) === network)
    if (activeMatches.length > 0) {
      return { index: activeMatches.includes(walletSlot) ? walletSlot : activeMatches[0], mismatch: false }
    }
  }

  // Priority 5: Reported walletSlot if configured, active (when physicalSlots set), and compatible
  if (
    inRange(walletSlot) &&
    cleanSim(sims[walletSlot]) &&
    (!hasActivePhysical || isActivePhysical(walletSlot)) &&
    isCompatible(sims[walletSlot])
  ) {
    return { index: walletSlot, mismatch: false }
  }

  // Priority 6: Any configured SIM matching the sender carrier network (legacy fallback when no physicalSlots set)
  if (network && !hasActivePhysical) {
    const matches = []
    for (let i = 0; i < sims.length; i++) {
      if (getNetworkFromSim(sims[i]) === network) matches.push(i)
    }
    if (matches.length > 0) {
      return { index: matches.includes(walletSlot) ? walletSlot : matches[0], mismatch: false }
    }
  }

  // Priority 7: No SIMs configured at all — fall back to clamped walletSlot
  if (sims.every(s => !cleanSim(s))) {
    const fallbackIdx = Math.max(0, Math.min(walletSlot ?? 0, Math.max(0, sims.length - 1)))
    return { index: fallbackIdx, mismatch: false }
  }

  // Priority 8: Reported walletSlot is empty (no conflicting carrier configured on it)
  if (inRange(walletSlot) && !cleanSim(sims[walletSlot]) && !hasActivePhysical) {
    return { index: walletSlot, mismatch: false }
  }

  // All active/candidate slots belong to a different carrier than sender network
  return { index: null, mismatch: true }
}
