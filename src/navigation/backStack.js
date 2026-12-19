// Inner screens in this app (shift details, transfer screen, ...) are React state,
// not routes. Without help, the phone's Back button / swipe-back leaves the app
// instead of closing the screen. A screen registers itself with useBackHandler()
// and gets a history entry; Back then closes that screen. The same stack drives the
// floating "رجوع" button.
import { useEffect, useRef } from 'react'

const stack = []
const listeners = new Set()
let suppress = 0       // popstate events caused by our own cleanup, to be ignored
let wired = false

const notify = () => listeners.forEach(l => l())

function wire() {
  if (wired || typeof window === 'undefined') return
  wired = true
  window.addEventListener('popstate', () => {
    if (suppress > 0) { suppress--; return }
    const entry = stack.pop()
    if (entry) { notify(); entry.onBack() }
  })
}

function push(onBack) {
  wire()
  const entry = { onBack }
  stack.push(entry)
  notify()
  try { window.history.pushState({ mallInner: true }, '') } catch { /* ignore */ }
  // Remove: called when the screen closed some other way (e.g. its own button).
  return () => {
    const i = stack.indexOf(entry)
    if (i === -1) return          // already closed by a Back press
    stack.splice(i, 1)
    notify()
    suppress++
    window.history.back()         // drop the history entry we added
  }
}

/** While `active` is true, Back closes this screen by calling `onBack`. */
export function useBackHandler(active, onBack) {
  const ref = useRef(onBack)
  useEffect(() => { ref.current = onBack })
  useEffect(() => {
    if (!active) return undefined
    return push(() => ref.current())
  }, [active])
}

export const subscribeBack = l => { listeners.add(l); return () => listeners.delete(l) }
export const getBackDepth = () => stack.length
export function goBack() { if (stack.length) window.history.back() }

// Screens with unsaved work register a saver here; it runs before any sign-out.
const beforeSignOut = new Set()
export function useBeforeSignOut(fn) {
  useEffect(() => {
    beforeSignOut.add(fn)
    return () => { beforeSignOut.delete(fn) }
  })
}
export async function runBeforeSignOut() {
  for (const fn of [...beforeSignOut]) {
    try { await fn() } catch (e) { console.error(e) }
  }
}
