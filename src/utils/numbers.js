import { roundMoney } from '../smsParser.js'

// --- Convert Arabic-Indic (٠-٩) & Eastern Arabic-Indic (۰-۹) digits to Latin (0-9) ---
export function toLatinDigits(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
}

// --- Sanitize decimal input (accepts Arabic digits/separators, outputs clean English decimal string) ---
export function sanitizeDecimalInput(raw) {
  if (raw === null || raw === undefined) return ''
  let s = toLatinDigits(raw)
    .replace(/[\u066B\u066C\u060C,]/g, '.')
    .replace(/[^0-9.]/g, '')

  const dotIdx = s.indexOf('.')
  if (dotIdx !== -1) {
    s = s.slice(0, dotIdx + 1) + s.slice(dotIdx + 1).replace(/\./g, '')
  }
  return s
}

// --- Format finite numbers using English digits (0-9) ---
export function formatNumber(value, maxFractionDigits = 2) {
  const num = Number(value)
  if (!Number.isFinite(num)) return '0'
  return num.toLocaleString('en-US', { maximumFractionDigits: maxFractionDigits })
}

// --- Default empty branch commission settings ---
export const DEFAULT_BRANCH_COMMISSION = {
  send_commission_type: 'percent',
  send_commission_value: 0,
  send_commission_min: 0,
  receive_commission_type: 'percent',
  receive_commission_value: 0,
  receive_commission_min: 0,
}

// --- Calculate send or receive commission from branch settings ---
export function calculateCommission(amount, settings, direction = 'send') {
  const amt = Number(amount)
  if (!Number.isFinite(amt) || amt <= 0 || !settings) return 0

  const prefix = direction === 'receive' ? 'receive_commission_' : 'send_commission_'
  const type = settings[`${prefix}type`] || 'percent'
  const val = Number(settings[`${prefix}value`] || 0)
  const min = Number(settings[`${prefix}min`] || 0)

  if (!Number.isFinite(val) || val <= 0) return 0
  if (type === 'fixed') return roundMoney(val)

  const computed = (amt * val) / 100
  return roundMoney(Math.max(computed, Number.isFinite(min) && min > 0 ? min : 0))
}

// --- Short Arabic summary of branch commission rule (English digits) ---
export function formatCommissionRule(settings, direction = 'send') {
  const prefix = direction === 'receive' ? 'receive_commission_' : 'send_commission_'
  const type = settings?.[`${prefix}type`] || 'percent'
  const val = Number(settings?.[`${prefix}value`] || 0)
  const min = Number(settings?.[`${prefix}min`] || 0)
  if (!(val > 0)) return '0 (غير محددة)'
  if (type === 'fixed') return `${roundMoney(val)} ج ثابت`
  return min > 0 ? `${val}% (أدنى ${roundMoney(min)} ج)` : `${val}%`
}
