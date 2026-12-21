// Turns raw Supabase Auth errors into short, friendly Arabic messages.
// kind: 'creds' | 'blocked' | 'limit' | 'network' | 'unknown'  (used for the icon/colour)
export function friendlyAuthError(error) {
  if (!error) return null
  const code = error.code || ''
  const msg = String(error.message || '').toLowerCase()

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { kind: 'network', text: 'مفيش اتصال بالإنترنت. اتأكد من النت وجرّب تاني.' }
  }
  if (code === 'user_banned' || /banned/.test(msg)) {
    return { kind: 'blocked', text: 'الحساب ده موقوف. كلّم الأدمن.' }
  }
  if (code === 'over_request_rate_limit' || error.status === 429 || /rate limit/.test(msg)) {
    return { kind: 'limit', text: 'محاولات كتير. استنى دقيقة وجرّب تاني.' }
  }
  if (code === 'email_not_confirmed') {
    return { kind: 'blocked', text: 'الحساب لسه مش مفعّل. كلّم الأدمن.' }
  }
  if (code === 'invalid_credentials' || /invalid login/.test(msg)) {
    return { kind: 'creds', text: 'الإيميل أو كلمة السر غلط. اتأكد وجرّب تاني.' }
  }
  if (error.status === 0 || /failed to fetch|network|load failed/.test(msg)) {
    return { kind: 'network', text: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرّب تاني.' }
  }
  return { kind: 'unknown', text: 'حصلت مشكلة غير متوقعة. جرّب تاني.' }
}
