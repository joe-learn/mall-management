// ============================================================
// Pure SMS parsing & classification utilities
// ============================================================

// --- Arabic ↔ Western digit normalization ---
export function normalizeDigits(str) {
  if (!str) return ''
  return str.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
}

// --- Extract amount from SMS body ---
export function extractAmount(body) {
  const normalized = normalizeDigits(body)
  // Match "EGP 10.5", "10.5 جنيه", "50 ج.م", "١٠ ج" (without matching words like "جديد")
  const pattern = /(?:EGP|ج\.?م\.?|جنيه|LE)\s*([0-9]+(?:[.,][0-9]+)?)|([0-9]+(?:[.,][0-9]+)?)\s*(?:EGP|ج\.?م\.?|جنيه|LE|ج(?=\s|$|[.,،!؟]))/i
  const match = normalized.match(pattern)
  if (!match) return null
  const raw = (match[1] || match[2]).replace(',', '.')
  const amount = parseFloat(raw)
  return amount > 0 ? amount : null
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

// --- Detect network from sender string ---
export function detectNetwork(sender) {
  if (!sender) return null
  const s = normalizeDigits(sender).toLowerCase()
  if (s.includes('vodafone') || s.includes('vf') || s.includes('فودافون')) return 'vodafone'
  if (s.includes('etisalat') || s.includes('e&') || s.includes('اتصالات') || s.includes('eand')) return 'etisalat'
  if (s.includes('orange') || s.includes('أورنج') || s.includes('اورنج')) return 'orange'
  if (s.includes('we') || s.includes('telecom') || s.includes('المصرية')) return 'we'
  return null
}

// --- SECURITY: Check if SMS sender is a trusted carrier gateway ---
// Personal phone numbers (all digits, 10-15 chars) are NOT trusted.
// Only official carrier alphanumeric sender IDs are trusted.
export function isTrustedSender(sender) {
  if (!sender) return false
  const s = normalizeDigits(sender).toLowerCase().trim()

  // If sender is a numeric phone number, it's a personal phone — never trust
  if (/^\+?[0-9]{10,15}$/.test(s)) return false

  // Known trusted carrier sender IDs
  const trustedIds = [
    'vodafonecash', 'vf-cash', 'vfcash', 'vodafone cash', 'vodafone',
    'etisalatcash', 'etisalat', 'e&cash', 'eandcash',
    'orangecash', 'orange cash', 'orange',
    'wepay', 'we pay', 'we cash', 'wecash',
    'فودافون كاش', 'فودافون',
    'اتصالات كاش', 'اتصالات',
    'أورنج كاش', 'اورنج كاش', 'أورنج', 'اورنج',
    'وي كاش', 'المصرية للاتصالات',
  ]
  return trustedIds.some(id => s.includes(id))
}

// --- Classify SMS body into a category ---
export function classifySms(body) {
  if (!body) return 'unknown'
  const lower = body.toLowerCase()
  const arabic = body

  // Cashback keywords — check FIRST (cashback SMS often contain "تم استلام" too)
  const cashbackKeywords = [
    'كاش باك', 'cashback', 'cash back', 'مكافأة', 'مكافاة',
    'bonus', 'reward', 'هدية', 'عرض',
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
    'رصيدك', 'رصيد محفظتك', 'المتاح', 'الرصيد الحالي',
    'remaining', 'balance', 'available balance', 'current balance',
    'رصيدك الحالي', 'الرصيد المتاح',
  ]
  for (const kw of balanceKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'balance'
  }

  return 'unknown'
}
