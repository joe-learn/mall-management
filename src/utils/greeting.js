export function getTimeGreeting(date = new Date()) {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) {
    return {
      period: 'morning',
      greeting: 'صباح الخير',
      wish: 'نتمنى لك وردية موفقة ويوم سعيد',
    }
  }
  if (hour >= 12 && hour < 17) {
    return {
      period: 'afternoon',
      greeting: 'نهارك سعيد',
      wish: 'يعطيك العافية في شغلك',
    }
  }
  return {
    period: 'evening',
    greeting: 'مساء الخير',
    wish: 'مساء هادي وشغل موفق',
  }
}

export function formatPersonalGreeting(name, date = new Date()) {
  const base = getTimeGreeting(date)
  const cleanName = typeof name === 'string' ? name.trim() : ''
  return {
    ...base,
    text: cleanName ? `${base.greeting}، ${cleanName}` : base.greeting,
  }
}
