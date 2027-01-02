import { useState, useEffect, useRef, useCallback } from 'react'
import { registerPlugin } from '@capacitor/core'
import { supabase } from '../supabase'
import { useAuth } from '../context/AuthContext'
import { processSms, manualConfirmTransfer } from '../smsProcessor'
import { extractBalanceAmount, computeWalletBalanceUpdate, roundMoney } from '../smsParser'
import NumericInput from '../components/NumericInput'
import { DEFAULT_BRANCH_COMMISSION, calculateCommission, formatCommissionRule, toLatinDigits } from '../utils/numbers'
import vodafoneLogo from '../assets/vodafonecash.png'
import etisalatLogo from '../assets/etisalatcash.png'
import orangeLogo from '../assets/orangcash.png'
import weLogo from '../assets/wecash.png'
import { useBackHandler, useBeforeSignOut } from '../navigation/backStack'
import StatusLabel from '../components/StatusLabel'
import ToastStack from '../components/ToastStack'
import { PhoneIcon, WalletIcon, ArrowUpIcon, ArrowDownIcon, TrashIcon, CheckCircleIcon, GreetingIcon } from '../components/Icons'
import { getTimeGreeting } from '../utils/greeting'

const Phone = registerPlugin('Phone')

const DEFAULT_FAWRY = [
  { machine_name: 'فوري رئيسي', opening: '', additions: '', collections: '', closing: '' },
  { machine_name: 'فوري هواء', opening: '', additions: '', collections: '', closing: '' },
  { machine_name: 'كاش اوت', opening: '', additions: '', collections: '', closing: '' },
  { machine_name: 'ممكن 1', opening: '', additions: '', collections: '', closing: '' },
  { machine_name: 'ممكن 2', opening: '', additions: '', collections: '', closing: '' },
]

const TOTAL_SLOTS = 10
const INITIAL_VISIBLE_SLOTS = 5

const createDefaultWallets = () =>
  Array.from({ length: TOTAL_SLOTS }, (_, i) => ({
    wallet_name: `محفظة ${i + 1}`,
    opening: '',
    closing: '',
  }))

const createEmptySims = () => Array(TOTAL_SLOTS).fill('')
const createEmptyPhysicalSlots = () => Array(TOTAL_SLOTS).fill(null)

function getCairoToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())
}

function buildSnapshotPayload(st) {
  if (!st.shift?.id) return null
  const instaOpening = Number(st.instagram.opening) || 0
  const instaNet = st.instapayTransactions.reduce(
    (sum, t) => sum + (t.type === 'out' ? -Number(t.amount || 0) : Number(t.amount || 0)),
    0
  )
  const physArr = st.physicalSlots || []
  return {
    p_shift_id: st.shift.id,
    p_fawry: st.fawry.map(m => ({
      machine_name: m.machine_name,
      opening: Number(m.opening) || 0,
      additions: Number(m.additions) || 0,
      collections: Number(m.collections) || 0,
      closing: Number(m.closing) || 0,
    })),
    p_drawer: {
      opening: Number(st.drawerOpening) || 0,
      closing: Number(st.drawerClosing) || 0,
    },
    p_wallets: st.wallets
      .map((w, i) => ({ w, i }))
      .filter(({ w, i }) => i < INITIAL_VISIBLE_SLOTS || st.sims[i] || w.opening !== '' || w.closing !== '' || physArr[i] != null)
      .map(({ w }) => {
        const openingNum = Number(w.opening) || 0
        const closingNum = w.closing !== '' && w.closing != null ? (Number(w.closing) || 0) : openingNum
        return {
          wallet_name: w.wallet_name,
          opening: openingNum,
          closing: closingNum,
        }
      }),
    p_instagram: {
      opening: instaOpening,
      closing: instaOpening + instaNet,
    },
    p_sims: st.sims
      .map((sim, i) => ({ sim, i }))
      .filter(({ sim, i }) => i < INITIAL_VISIBLE_SLOTS || sim || physArr[i] != null)
      .map(({ sim, i }) => ({
        slot_number: i + 1,
        sim_number: sim || '',
        physical_slot: physArr[i] === 0 || physArr[i] === 1 ? physArr[i] : null,
      })),
  }
}

export default function ShiftForm() {
  const { profile, signOut } = useAuth()
  const [shift, setShift] = useState(null)
  const [todayShiftCount, setTodayShiftCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [activeSection, setActiveSection] = useState('fawry')
  const [currentTime, setCurrentTime] = useState(new Date())
  const [transferWallet, setTransferWallet] = useState(null)
  const [transferAmount, setTransferAmount] = useState('')
  const [transferPhone, setTransferPhone] = useState('')
  const [transferCommission, setTransferCommission] = useState('')
  const [editingTransferComm, setEditingTransferComm] = useState(null)
  const [branchCommission, setBranchCommission] = useState({ ...DEFAULT_BRANCH_COMMISSION })
  const [transfers, setTransfers] = useState([])
  const [editingSim, setEditingSim] = useState(null)
  const [editingSimValue, setEditingSimValue] = useState('')
  const [pendingTransfer, setPendingTransfer] = useState(null) // 1. التحويل المعلق

  // Phone Back / the floating back button closes the transfer screen.
  useBackHandler(transferWallet !== null, () => {
    setTransferWallet(null); setTransferAmount(''); setTransferPhone(''); setTransferCommission(''); setEditingTransferComm(null); setPendingTransfer(null)
  })
  const [notifications, setNotifications] = useState([]) // Persistent SMS notifications
  const [expandedSmsId, setExpandedSmsId] = useState(null) // ID of transfer whose SMS is expanded
  const [isCalling, setIsCalling] = useState(false) // Prevent double clicks on call button
  const [cashCommission, setCashCommission] = useState(false) // Toggle: commission received in cash
  const [commissionRate, setCommissionRate] = useState('5') // Default commission amount per transfer

  const [fawry, setFawry] = useState(() => DEFAULT_FAWRY.map(m => ({ ...m })))

  const [drawerOpening, setDrawerOpening] = useState('')
  const [drawerClosing, setDrawerClosing] = useState('')
  const [movements, setMovements] = useState([])
  const [newMovement, setNewMovement] = useState({ type: 'in', amount: '', description: '' })
  const [editingMovement, setEditingMovement] = useState(null)

  const [wallets, setWallets] = useState(createDefaultWallets)

  const [instagram, setInstagram] = useState({ opening: '', closing: '' })
  const [instapayTransactions, setInstapayTransactions] = useState([])
  const [newInstapay, setNewInstapay] = useState({ sender_name: '', amount: '', note: '', phone: '' })
  const [editingInstapay, setEditingInstapay] = useState(null)
  const [instapayType, setInstapayType] = useState('in') // 'in' for receive, 'out' for send
  const [addCommissionToDrawer, setAddCommissionToDrawer] = useState(false)
  const [instapayCommission, setInstapayCommission] = useState('5')
  const [sims, setSims] = useState(createEmptySims)
  const [physicalSlots, setPhysicalSlots] = useState(createEmptyPhysicalSlots)
  const [showMoreSims, setShowMoreSims] = useState(false)
  const [swapModal, setSwapModal] = useState(null)
  const [reattachIndex, setReattachIndex] = useState(null)
  const [lastSaved, setLastSaved] = useState(null)
  const [smsPermissionDenied, setSmsPermissionDenied] = useState(false)

  const latestStateRef = useRef({ shift, fawry, drawerOpening, drawerClosing, wallets, instagram, instapayTransactions, sims, physicalSlots, branchCommission })
  const lastSavedSigRef = useRef('')
  const pendingBalanceCheckRef = useRef(null)
  const saveTimerRef = useRef(null)
  const notifTimersRef = useRef(new Map())
  const smsPollTimersRef = useRef([])
  const transferUiRef = useRef({ transferWallet, cashCommission, commissionRate })

  useEffect(() => {
    latestStateRef.current = { shift, fawry, drawerOpening, drawerClosing, wallets, instagram, instapayTransactions, sims, physicalSlots, branchCommission }
  }, [shift, fawry, drawerOpening, drawerClosing, wallets, instagram, instapayTransactions, sims, physicalSlots, branchCommission])

  useEffect(() => {
    transferUiRef.current = { transferWallet, cashCommission, commissionRate }
  }, [transferWallet, cashCommission, commissionRate])

  useEffect(() => {
    const timers = notifTimersRef.current
    const pollTimers = smsPollTimersRef.current
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      timers.forEach(t => clearTimeout(t))
      timers.clear()
      pollTimers.forEach(t => clearTimeout(t))
      pollTimers.length = 0
    }
  }, [])

  // --- SMS notification helper ---
  const dismissNotification = useCallback((tag) => {
    const existing = notifTimersRef.current.get(tag)
    if (existing) {
      clearTimeout(existing)
      notifTimersRef.current.delete(tag)
    }
    setNotifications(prev => prev.filter(n => n.id !== tag))
  }, [])

  const pushNotification = useCallback((message, type = 'info', tag = null) => {
    const id = tag || (Date.now() + Math.random())
    const existing = notifTimersRef.current.get(id)
    if (existing) clearTimeout(existing)

    const ttl = type === 'danger' ? 6000 : type === 'warning' ? 4500 : 3200
    const entry = { id, key: `${id}_${Date.now()}_${Math.random()}`, message, type, ttl }

    setNotifications(prev => {
      const next = tag
        ? [...prev.filter(n => n.id !== tag), entry]
        : [...prev, entry]
      return next.slice(-3)
    })

    const timer = setTimeout(() => {
      notifTimersRef.current.delete(id)
      setNotifications(prev => prev.filter(n => n.id !== id))
    }, ttl)
    notifTimersRef.current.set(id, timer)
  }, [])

  const updateWallet = useCallback((i, field, value) => {
    setWallets(prev => prev.map((w, idx) => (idx === i ? { ...w, [field]: value } : w)))
  }, [])

  const saveNow = useCallback(async ({ onlyIfDirty = false } = {}) => {
    const st = latestStateRef.current
    if (!st.shift?.id || st.shift?.status !== 'open') return true
    const payload = buildSnapshotPayload(st)
    if (!payload) return true
    const sig = JSON.stringify(payload)
    if (onlyIfDirty && sig === lastSavedSigRef.current) return true

    const { error } = await supabase.rpc('save_shift_snapshot', payload)
    if (error) {
      console.error('[saveNow]', error)
      pushNotification('⚠️ تعذر حفظ البيانات: ' + error.message, 'warning', 'save_error')
      return false
    }
    lastSavedSigRef.current = sig
    setLastSaved(new Date())
    setTimeout(() => setLastSaved(null), 2000)
    return true
  }, [pushNotification])

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveNow({ onlyIfDirty: true })
    }, 400)
  }, [saveNow])

  const applyWalletBalance = useCallback((walletIdx, updateSpec) => {
    const current = latestStateRef.current.wallets
    if (!current || !current[walletIdx]) return null
    const calc = computeWalletBalanceUpdate(current[walletIdx], updateSpec)
    const nextWallets = current.map((w, idx) => (idx === walletIdx ? calc.nextWallet : w))
    latestStateRef.current = { ...latestStateRef.current, wallets: nextWallets }
    setWallets(nextWallets)
    scheduleSave()
    return calc
  }, [scheduleSave])

  // The floating "logout" button must save the open shift first, like the header one does.
  useBeforeSignOut(async () => { if (shift?.status === 'open') await saveNow() })

  const shiftId = shift?.id
  const profileId = profile?.id

  const loadTransfers = useCallback(async (walletIndex) => {
    if (!shiftId) return
    const { data, error } = await supabase
      .from('transfers')
      .select('*, sms_transactions!transfers_sms_id_fkey(body)')
      .eq('shift_id', shiftId)
      .eq('wallet_index', walletIndex)
      .order('created_at', { ascending: false })
    if (error) {
      console.error('[loadTransfers]', error)
      pushNotification('⚠️ تعذر تحميل التحويلات: ' + error.message, 'warning', 'transfers_error')
      return
    }
    setTransfers(data || [])
  }, [shiftId, pushNotification])

  // --- Handle incoming SMS through the processor ---
  const handleSmsReceived = useCallback(async (sms) => {
    if (!shiftId || !profileId) return
    if (sms.shiftId && sms.shiftId !== shiftId) return

    const result = await processSms(
      { sender: sms.sender, body: sms.body, walletSlot: sms.walletSlot, simNumber: sms.simNumber, trusted: sms.trusted },
      {
        shiftId,
        employeeId: profileId,
        sims: latestStateRef.current.sims,
        physicalSlots: latestStateRef.current.physicalSlots,
        getWallets: () => latestStateRef.current.wallets,
        pendingBalanceCheck: pendingBalanceCheckRef.current,
        getReceiveCommission: (amt) => {
          const ui = transferUiRef.current
          if (ui.cashCommission && ui.commissionRate !== '') {
            return Math.max(0, Number(ui.commissionRate) || 0)
          }
          return calculateCommission(amt, latestStateRef.current.branchCommission, 'receive')
        },
        onTransferUpdated: (transferId, newStatus, walletIdx, isIncoming, amount, receiveCommission = 0) => {
          const ui = transferUiRef.current
          if (ui.transferWallet === walletIdx) {
            loadTransfers(walletIdx)
          }
          if (newStatus === 'completed') {
            if (isIncoming) {
              if (receiveCommission > 0) {
                const payout = roundMoney(Number(amount || 0) - receiveCommission)
                pushNotification(`📥 تم استلام ${amount} ج — العمولة: ${receiveCommission} ج — سلّم العميل: ${payout} ج`, 'success')
              } else {
                pushNotification(`📥 تم استلام ${amount} جنيه بنجاح`, 'success')
              }
              dismissNotification('ussd_pending') // clear USSD waiting message
            } else {
              pushNotification('✅ تم تأكيد التحويل تلقائياً', 'success')
              dismissNotification('ussd_pending') // clear USSD waiting message
              // Clear pending transfer UI if it matches
              setPendingTransfer(null)
              localStorage.removeItem('pendingTransfer')
              localStorage.removeItem('transferWalletIndex')
            }
          } else if (newStatus === 'ambiguous') {
            pushNotification('⚠️ أكثر من تحويل مطابق — يحتاج مراجعة يدوية', 'warning')
          }
        },
        onBalanceUpdated: (walletIdx, updateSpec) => {
          applyWalletBalance(walletIdx, updateSpec)
        },
      }
    )

    if (result) {
      if (result.blocked) {
        const amtPart = result.blocked.amount != null ? ` بمبلغ ${result.blocked.amount} جنيه` : ''
        pushNotification(
          `🚨 تحذير احتيال! تم رفض رسالة غير موثوقة من "${result.blocked.sender}"${amtPart} — لم يتم تعديل الرصيد`,
          'danger'
        )
      } else if (result.skippedReason === 'wallet_mismatch') {
        pushNotification(
          `⚠️ وصلت رسالة رصيد (${result.amount} جنيه) لكن لا توجد محفظة مطابقة لشبكة المرسل`,
          'warning'
        )
      } else if (result.category === 'balance' && result.amount != null) {
        const wName = latestStateRef.current.wallets[result.walletIdx]?.wallet_name || 'المحفظة'
        if (pendingBalanceCheckRef.current?.walletIndex === result.walletIdx) {
          pendingBalanceCheckRef.current = null
        }
        if (result.appliedAsOpening) {
          pushNotification(`✅ تم تسجيل رصيد البداية تلقائياً (${wName}): ${result.amount} جنيه`, 'success', `balance_${result.walletIdx}`)
        } else if (!result.unchanged) {
          pushNotification(`💰 تم تحديث رصيد النهاية (${wName}): ${result.amount} جنيه`, 'info', `balance_${result.walletIdx}`)
        }
      }
      // Transfer confirmations are handled by onTransferUpdated above
      // Cashback, unknown, and promotional messages are silently saved to DB without notification
    }
  }, [shiftId, profileId, loadTransfers, pushNotification, dismissNotification, applyWalletBalance])

  // Developer testing helper to simulate incoming SMS messages from the console
  useEffect(() => {
    window.simulateSms = (body, sender = 'VodafoneCash', slot = 0) => {
      console.log('Simulating SMS receipt:', { body, sender, slot })
      handleSmsReceived({
        sender,
        body,
        walletSlot: slot,
        simNumber: sims[slot] || '01027332347',
        shiftId: shift?.id
      })
    }
    return () => {
      delete window.simulateSms
    }
  }, [handleSmsReceived, sims, shift?.id])

  useEffect(() => {
    if (!window.Capacitor?.isNativePlatform()) return

    Phone.requestSmsPermissions?.()
      .then(() => setSmsPermissionDenied(false))
      .catch(() => setSmsPermissionDenied(true))

    const listenerPromise = Phone.addListener?.('smsReceived', async (sms) => {
      await handleSmsReceived(sms)
    })

    const ussdListenerPromise = Phone.addListener?.('ussdResponse', async (data) => {
      const responseText = data?.response
      const pending = pendingBalanceCheckRef.current
      if (!responseText || !pending || pending.ussdHandled) return
      if (Date.now() - pending.at > 120000) {
        pendingBalanceCheckRef.current = null
        return
      }

      const amount = extractBalanceAmount(responseText)
      // Do NOT clear pendingBalanceCheckRef on intermediate dialogs like "تشغيل USSD..."
      if (amount === null) return

      const res = applyWalletBalance(pending.walletIndex, { type: 'balance_set', amount })
      const wName = latestStateRef.current.wallets[pending.walletIndex]?.wallet_name || 'المحفظة'
      pendingBalanceCheckRef.current = { ...pending, ussdHandled: true }

      if (res?.setOpening) {
        pushNotification(`✅ تم تسجيل رصيد البداية تلقائياً (${wName}): ${res.balanceAfter} جنيه`, 'success', `balance_${pending.walletIndex}`)
      } else if (res) {
        pushNotification(`💰 تم تحديث رصيد النهاية (${wName}): ${res.balanceAfter} جنيه`, 'info', `balance_${pending.walletIndex}`)
      }
    })

    return () => { 
      listenerPromise?.then?.(h => h.remove()) 
      ussdListenerPromise?.then?.(h => h.remove())
    }
  }, [handleSmsReceived, applyWalletBalance, pushNotification])

  useEffect(() => {
    if (!window.Capacitor?.isNativePlatform() || !shift?.id) return
    Phone.setShiftContext?.({ shiftId: shift.id, sims, physicalSlots }).catch(() => {})

    Phone.drainPendingSms?.().then(async ({ events }) => {
      const pending = JSON.parse(events || '[]')
      for (const sms of pending) {
        if (sms.shiftId && sms.shiftId !== shift.id) continue
        await handleSmsReceived(sms)
      }
    }).catch(() => {})
  }, [shift?.id, sims, physicalSlots, handleSmsReceived])

  useEffect(() => {
    if (!shift?.id || shift?.status !== 'open') return
    const interval = setInterval(() => { saveNow({ onlyIfDirty: true }) }, 30000)
    return () => clearInterval(interval)
  }, [shift?.id, shift?.status, saveNow])

  const loadShiftData = useCallback(async (shiftId) => {
    const { data, error } = await supabase.rpc('get_shift_workspace', { p_shift_id: shiftId })
    if (error || !data) {
      console.error('[loadShiftData]', error)
      if (error) pushNotification('⚠️ تعذر تحميل بيانات الوردية: ' + error.message, 'warning', 'load_error')
      return
    }

    const defaultOrder = ['فوري رئيسي', 'فوري هواء', 'كاش اوت', 'ممكن 1', 'ممكن 2']
    let nextFawry = DEFAULT_FAWRY.map(m => ({ ...m }))
    if (data.fawry?.length) {
      const sanitized = data.fawry.map(item => ({
        ...item,
        opening: item.opening === 0 ? '' : (item.opening ?? ''),
        additions: item.additions === 0 ? '' : (item.additions ?? ''),
        collections: item.collections === 0 ? '' : (item.collections ?? ''),
        closing: item.closing === 0 ? '' : (item.closing ?? ''),
      }))
      sanitized.sort((a, b) => defaultOrder.indexOf(a.machine_name) - defaultOrder.indexOf(b.machine_name))
      nextFawry = sanitized
    }
    const nextDrawerOpening = data.drawer ? (data.drawer.opening === 0 ? '' : (data.drawer.opening ?? '')) : ''
    const nextDrawerClosing = data.drawer ? (data.drawer.closing === 0 ? '' : (data.drawer.closing ?? '')) : ''
    const nextMovements = data.movements || []

    const defaultWallets = createDefaultWallets()
    let nextWallets = defaultWallets
    if (data.wallets?.length) {
      nextWallets = defaultWallets.map(def => {
        const found = data.wallets.find(w => w.wallet_name === def.wallet_name)
        if (found) {
          return {
            ...found,
            opening: found.opening === 0 ? '' : (found.opening ?? ''),
            closing: found.closing === 0 ? '' : (found.closing ?? ''),
          }
        }
        return { ...def }
      })
    }

    const nextInstagram = data.instagram
      ? {
          ...data.instagram,
          opening: data.instagram.opening === 0 ? '' : (data.instagram.opening ?? ''),
          closing: data.instagram.closing === 0 ? '' : (data.instagram.closing ?? ''),
        }
      : { opening: '', closing: '' }

    const nextSims = createEmptySims()
    const nextPhysical = createEmptyPhysicalSlots()
    const hasExplicitPhysical = (data.sims || []).some(s => s.physical_slot === 0 || s.physical_slot === 1)
    ;(data.sims || []).forEach(s => {
      const idx = (s.slot_number || 0) - 1
      if (idx >= 0 && idx < TOTAL_SLOTS) {
        nextSims[idx] = s.sim_number || ''
        if (s.physical_slot === 0 || s.physical_slot === 1) {
          nextPhysical[idx] = s.physical_slot
        }
      }
    })
    if (!hasExplicitPhysical) {
      if (nextSims[0]) nextPhysical[0] = 0
      if (nextSims[1]) nextPhysical[1] = 1
    }
    const hasExtraSlots = nextSims.some((s, idx) => idx >= INITIAL_VISIBLE_SLOTS && !!s)
      || nextWallets.some((w, idx) => idx >= INITIAL_VISIBLE_SLOTS && (w.opening !== '' || w.closing !== ''))
      || nextPhysical.some((p, idx) => idx >= INITIAL_VISIBLE_SLOTS && p != null)
    const nextInstapay = data.instapay || []

    setFawry(nextFawry)
    setDrawerOpening(nextDrawerOpening)
    setDrawerClosing(nextDrawerClosing)
    setMovements(nextMovements)
    setWallets(nextWallets)
    setInstagram(nextInstagram)
    setSims(nextSims)
    setPhysicalSlots(nextPhysical)
    setShowMoreSims(hasExtraSlots)
    setInstapayTransactions(nextInstapay)
    setBranchCommission({
      ...DEFAULT_BRANCH_COMMISSION,
      ...(data.branch_commission || {}),
    })

    lastSavedSigRef.current = JSON.stringify(buildSnapshotPayload({
      shift: { id: shiftId },
      fawry: nextFawry,
      drawerOpening: nextDrawerOpening,
      drawerClosing: nextDrawerClosing,
      wallets: nextWallets,
      instagram: nextInstagram,
      instapayTransactions: nextInstapay,
      sims: nextSims,
      physicalSlots: nextPhysical,
    }))
  }, [pushNotification])

  const openOrGetShift = useCallback(async () => {
    setLoading(true)
    const today = getCairoToday()

    // جيب كل ورديات الموظف النهارده
    const { data: todayShifts } = await supabase
      .from('shifts')
      .select('*')
      .eq('employee_id', profile.id)
      .eq('date', today)
      .order('shift_number', { ascending: false })

    setTodayShiftCount(todayShifts?.length || 0)
    const openShift = todayShifts?.find(s => s.status === 'open')
    if (openShift) {
      setShift(openShift)
      await loadShiftData(openShift.id)
    } else {
      setShift(null)
    }
    setLoading(false)
  }, [profile.id, loadShiftData])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    openOrGetShift()
    const timer = setInterval(() => setCurrentTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [openOrGetShift])

  useEffect(() => {
    if (!shift?.id || shift?.status !== 'open' || !shift?.start_time) return

    const checkShiftExpiry = setInterval(async () => {
      const start = new Date(shift.start_time)
      const now = new Date()
      const diffMinutes = (now - start) / 1000 / 60

      // بعد ٨ ساعات (٤٨٠ دقيقة) يبدأ يحذر
      if (diffMinutes >= 480 && diffMinutes < 490) {
        const remaining = Math.floor(490 - diffMinutes)
        alert(`⚠️ الوردية هتقفل تلقائي خلال ${remaining} دقيقة — راجع حساباتك وافضل جاهز`)
      }

      // بعد ٨ ساعات و١٠ دقائق (٤٩٠ دقيقة) تقفل تلقائي
      if (diffMinutes >= 490) {
        const saved = await saveNow()
        if (!saved) {
          pushNotification('⚠️ تعذر حفظ بيانات الوردية قبل الإغلاق التلقائي', 'warning', 'save_error')
          return
        }
        const { error } = await supabase.from('shifts')
          .update({ status: 'closed', end_time: new Date().toISOString() })
          .eq('id', shift.id)
        if (error) {
          pushNotification('⚠️ تعذر إغلاق الوردية تلقائياً: ' + error.message, 'warning', 'close_error')
          return
        }
        clearInterval(checkShiftExpiry)
        setShift(null)
        setTodayShiftCount(c => c + 1)
        setFawry(DEFAULT_FAWRY.map(m => ({ ...m })))
        setDrawerOpening(''); setDrawerClosing('')
        setMovements([])
        setWallets(createDefaultWallets())
        setInstagram({ opening: '', closing: '' })
        setInstapayTransactions([])
        setSims(createEmptySims())
        setPhysicalSlots(createEmptyPhysicalSlots())
        setShowMoreSims(false)
        lastSavedSigRef.current = ''
        alert('⏰ تم إغلاق الوردية تلقائياً بعد 8 ساعات و10 دقائق')
      }
    }, 60000) // بيشوف كل دقيقة

    return () => clearInterval(checkShiftExpiry)
  }, [shift?.id, shift?.status, shift?.start_time, saveNow, pushNotification])

  async function startShift() {
    const { data: newShift, error } = await supabase.rpc('start_shift')
    if (error) {
      alert(error.message || 'تعذر بدء الوردية')
      return
    }
    if (newShift) {
      setShift(newShift)
      setTodayShiftCount(c => Math.max(c, newShift.shift_number || 1))
      await loadShiftData(newShift.id)
    }
  }

  function updateFawry(i, field, value) { const u = [...fawry]; u[i][field] = value; setFawry(u) }

  function getAutoPhysicalSlot(slotIdx, nextNumber, currentSims, currentPhysical) {
    if (!nextNumber) return null
    if (currentPhysical[slotIdx] === 0 || currentPhysical[slotIdx] === 1) return currentPhysical[slotIdx]
    if (!currentSims[slotIdx]) {
      if (!currentPhysical.includes(0)) return 0
      if (!currentPhysical.includes(1)) return 1
    }
    return null
  }

  const isSlotArchived = (idx) => !!sims[idx] && physicalSlots[idx] !== 0 && physicalSlots[idx] !== 1

  function findDuplicateSimSlot(normalizedNumber, ignoreIndex = -1) {
    if (!normalizedNumber) return -1
    const list = latestStateRef.current.sims
    for (let idx = 0; idx < list.length; idx++) {
      if (idx !== ignoreIndex && list[idx] && list[idx] === normalizedNumber) {
        return idx
      }
    }
    return -1
  }

  function startSimSwap(oldIndex) {
    const phys = latestStateRef.current.physicalSlots[oldIndex]
    if (phys !== 0 && phys !== 1) {
      alert('الشريحة دي مش مركّبة حالياً في SIM 1 أو SIM 2.')
      return
    }
    const currentSims = latestStateRef.current.sims
    const currentWallets = latestStateRef.current.wallets
    const nextIdx = currentSims.findIndex(
      (s, idx) => !s && currentWallets[idx]?.opening === '' && currentWallets[idx]?.closing === ''
    )
    if (nextIdx === -1) {
      alert('تم استخدام كل الـ 10 شرائح في هذه الوردية.')
      return
    }
    setReattachIndex(null)
    setSwapModal({ oldIndex, targetIndex: nextIdx, physicalSlot: phys, newNumber: '' })
  }

  async function confirmSimSwap() {
    if (!swapModal || !shift?.id) return
    const newNumber = toLatinDigits(swapModal.newNumber).replace(/\s/g, '')
    if (!/^01[0125][0-9]{8}$/.test(newNumber)) {
      alert('من فضلك أدخل رقم موبايل مصري صحيح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015)')
      return
    }
    const dupIdx = findDuplicateSimSlot(newNumber)
    if (dupIdx !== -1) {
      alert(`الرقم ده مسجّل بالفعل في محفظة ${dupIdx + 1}!\nلو ركّبته تاني في الموبايل اضغط «إعادة تركيب» على محفظة ${dupIdx + 1} عشان تكمل على نفس رصيدها بدون تداخل.`)
      return
    }

    const { oldIndex, targetIndex, physicalSlot } = swapModal
    const currentSims = latestStateRef.current.sims
    const currentPhys = latestStateRef.current.physicalSlots
    const rows = [
      { shift_id: shift.id, slot_number: oldIndex + 1, sim_number: currentSims[oldIndex] || '', physical_slot: null },
      { shift_id: shift.id, slot_number: targetIndex + 1, sim_number: newNumber, physical_slot: physicalSlot },
    ]
    const { error } = await supabase.from('sim_numbers').upsert(rows, { onConflict: 'shift_id,slot_number' })
    if (error) {
      alert('تعذر تنفيذ التبديل: ' + error.message)
      return
    }

    const nextSims = [...currentSims]
    nextSims[targetIndex] = newNumber
    const nextPhys = [...currentPhys]
    nextPhys[oldIndex] = null
    nextPhys[targetIndex] = physicalSlot
    latestStateRef.current = { ...latestStateRef.current, sims: nextSims, physicalSlots: nextPhys }
    setSims(nextSims)
    setPhysicalSlots(nextPhys)
    pendingBalanceCheckRef.current = null
    if (targetIndex >= INITIAL_VISIBLE_SLOTS) setShowMoreSims(true)
    setSwapModal(null)
    scheduleSave()
    const trayLabel = physicalSlot === 0 ? 'SIM 1' : 'SIM 2'
    pushNotification(
      `✅ تم حفظ محفظة ${oldIndex + 1} بكل أرقامها وتفعيل محفظة ${targetIndex + 1} على ${trayLabel} — اضغط «استعلام الرصيد» الآن`,
      'success',
      'sim_swap'
    )
  }

  async function assignPhysicalSlot(slotIdx, targetPhysical) {
    if (!shift?.id) return
    const prevPhys = latestStateRef.current.physicalSlots
    const currentSims = latestStateRef.current.sims
    const nextPhys = [...prevPhys]
    let swappedIdx = -1

    if (targetPhysical === 0 || targetPhysical === 1) {
      for (let idx = 0; idx < TOTAL_SLOTS; idx++) {
        if (idx !== slotIdx && nextPhys[idx] === targetPhysical) {
          nextPhys[idx] = null
          swappedIdx = idx
        }
      }
    }
    nextPhys[slotIdx] = targetPhysical

    const rows = [
      { shift_id: shift.id, slot_number: slotIdx + 1, sim_number: currentSims[slotIdx] || '', physical_slot: nextPhys[slotIdx] },
    ]
    if (swappedIdx !== -1) {
      rows.push({
        shift_id: shift.id,
        slot_number: swappedIdx + 1,
        sim_number: currentSims[swappedIdx] || '',
        physical_slot: null,
      })
    }

    const { error } = await supabase.from('sim_numbers').upsert(rows, { onConflict: 'shift_id,slot_number' })
    if (error) {
      pushNotification('⚠️ تعذر تحديث مكان الشريحة: ' + error.message, 'warning', 'sim_error')
      return
    }

    latestStateRef.current = { ...latestStateRef.current, physicalSlots: nextPhys }
    setPhysicalSlots(nextPhys)
    setReattachIndex(null)
    pendingBalanceCheckRef.current = null
    if (targetPhysical === 0 || targetPhysical === 1) {
      const trayLabel = targetPhysical === 0 ? 'SIM 1' : 'SIM 2'
      const swappedNote = swappedIdx !== -1
        ? ` — ومحفظة ${swappedIdx + 1} اتنقلت لحالة محفوظة بكل أرقامها`
        : ''
      pushNotification(`✅ تم تعيين محفظة ${slotIdx + 1} على ${trayLabel}${swappedNote}`, 'success', 'sim_swap')
    } else {
      pushNotification(`💾 محفظة ${slotIdx + 1} أصبحت محفوظة (متشالة) بكل أرقامها لنهاية الوردية`, 'info', 'sim_swap')
    }
  }

  async function saveSim(i, value) {
    const normalized = toLatinDigits(value).replace(/\s/g, '')
    const dupIdx = findDuplicateSimSlot(normalized, i)
    if (dupIdx !== -1) {
      alert(`الرقم ده مسجّل بالفعل في محفظة ${dupIdx + 1}!\nلو ركّبته تاني في الموبايل اضغط «إعادة تركيب» على محفظة ${dupIdx + 1} عشان تكمل على نفس رصيدها بدون تداخل.`)
      return false
    }
    const currentSims = latestStateRef.current.sims
    const currentPhys = latestStateRef.current.physicalSlots
    const nextPhysVal = getAutoPhysicalSlot(i, normalized, currentSims, currentPhys)
    const { error } = await supabase.from('sim_numbers').upsert(
      { shift_id: shift?.id, slot_number: i + 1, sim_number: normalized, physical_slot: nextPhysVal },
      { onConflict: 'shift_id,slot_number' }
    )
    if (error) {
      alert('تعذر حفظ رقم الشريحة: ' + error.message)
      return false
    }
    const nextSims = [...currentSims]; nextSims[i] = normalized
    const nextPhys = [...currentPhys]; nextPhys[i] = nextPhysVal
    latestStateRef.current = { ...latestStateRef.current, sims: nextSims, physicalSlots: nextPhys }
    setSims(nextSims)
    setPhysicalSlots(nextPhys)
    return true
  }

  async function deleteSim(i) {
    const hasBalance = wallets[i]?.opening !== '' || wallets[i]?.closing !== ''
    const confirmMsg = hasBalance
      ? 'الشريحة دي ليها أرصدة مسجلة في الوردية!\nلو شلتها من الموبايل مش محتاج تحذفها — اختار "محفوظة (متشالة)" عشان تفضل أرقامها محفوظة لنهاية الوردية.\n\nمتأكد إنك عاوز تمسح رقم الشريحة؟'
      : 'هل تريد حذف رقم الشريحة؟'
    if (!window.confirm(confirmMsg)) return
    const { error } = await supabase.from('sim_numbers').upsert(
      { shift_id: shift.id, slot_number: i + 1, sim_number: '', physical_slot: null },
      { onConflict: 'shift_id,slot_number' }
    )
    if (error) {
      alert('تعذر حذف رقم الشريحة: ' + error.message)
      return
    }
    const nextSims = [...sims]; nextSims[i] = ''
    const nextPhys = [...physicalSlots]; nextPhys[i] = null
    latestStateRef.current = { ...latestStateRef.current, sims: nextSims, physicalSlots: nextPhys }
    setSims(nextSims)
    setPhysicalSlots(nextPhys)
  }

  async function addMovement() {
    const amountNum = Number(newMovement.amount)
    if (!newMovement.amount || !(amountNum > 0)) {
      alert('من فضلك أدخل مبلغاً أكبر من صفر')
      return
    }
    const { data, error } = await supabase.from('drawer_movements')
      .insert({ ...newMovement, amount: amountNum, shift_id: shift.id }).select().single()
    if (error || !data) {
      alert('تعذر إضافة الحركة: ' + (error?.message || 'خطأ غير معروف'))
      return
    }
    setMovements([...movements, data])
    setNewMovement({ type: 'in', amount: '', description: '' })
  }

  async function deleteMovement(id) {
    if (!window.confirm('هل تريد حذف هذه الحركة؟')) return
    const { error } = await supabase.from('drawer_movements').delete().eq('id', id)
    if (error) {
      alert('تعذر حذف الحركة: ' + error.message)
      return
    }
    setMovements(movements.filter(m => m.id !== id))
  }

  async function saveEditMovement() {
    const amountNum = Number(editingMovement.amount)
    if (!(amountNum > 0)) {
      alert('من فضلك أدخل مبلغاً أكبر من صفر')
      return
    }
    const { data, error } = await supabase.from('drawer_movements')
      .update({ type: editingMovement.type, amount: amountNum, description: editingMovement.description })
      .eq('id', editingMovement.id).select().single()
    if (error || !data) {
      alert('تعذر تعديل الحركة: ' + (error?.message || 'خطأ غير معروف'))
      return
    }
    setMovements(movements.map(m => m.id === data.id ? data : m))
    setEditingMovement(null)
  }

  async function addInstapayTransaction() {
    const amountNum = Number(newInstapay.amount)
    if (!newInstapay.amount || !(amountNum > 0)) {
      alert('من فضلك أدخل مبلغاً أكبر من صفر')
      return
    }
    const isOut = instapayType === 'out'
    const commissionVal = (!isOut && addCommissionToDrawer) ? (Number(instapayCommission) || 0) : 0
    if (commissionVal < 0) {
      alert('العمولة لا يمكن أن تكون بالسالب')
      return
    }

    const { data, error } = await supabase.from('instapay_transactions')
      .insert({
        shift_id: shift.id, employee_id: profile.id,
        sender_name: newInstapay.sender_name, amount: amountNum,
        note: newInstapay.note, phone: newInstapay.phone,
        type: instapayType,
        commission: commissionVal
      }).select().single()

    if (error || !data) {
      alert('تعذر إضافة عملية إنستاباي: ' + (error?.message || 'خطأ غير معروف'))
      return
    }

    setInstapayTransactions([data, ...instapayTransactions])

    if (!isOut && addCommissionToDrawer && commissionVal > 0) {
      pushNotification(`💵 تم تسجيل عمولة ${commissionVal} ج على العملية`, 'info')
    }

    setNewInstapay({ sender_name: '', amount: '', note: '', phone: '' })
    setAddCommissionToDrawer(false)
    setInstapayCommission('5')
  }

  async function deleteInstapayTransaction(id) {
    if (!window.confirm('هل تريد حذف هذه العملية؟')) return
    const { error } = await supabase.from('instapay_transactions').delete().eq('id', id)
    if (error) {
      alert('تعذر حذف العملية: ' + error.message)
      return
    }
    setInstapayTransactions(instapayTransactions.filter(t => t.id !== id))
  }

  async function saveEditInstapay() {
    const amountNum = Number(editingInstapay.amount)
    if (!(amountNum > 0)) {
      alert('من فضلك أدخل مبلغاً أكبر من صفر')
      return
    }
    const { data, error } = await supabase.from('instapay_transactions')
      .update({
        sender_name: editingInstapay.sender_name,
        amount: amountNum,
        note: editingInstapay.note,
        phone: editingInstapay.phone,
        type: editingInstapay.type,
        commission: Math.max(0, Number(editingInstapay.commission) || 0)
      })
      .eq('id', editingInstapay.id).select().single()
    if (error || !data) {
      alert('تعذر تعديل العملية: ' + (error?.message || 'خطأ غير معروف'))
      return
    }
    setInstapayTransactions(instapayTransactions.map(t => t.id === data.id ? data : t))
    setEditingInstapay(null)
  }

  async function handleSignOut() {
    if (shift?.status === 'open') await saveNow()
    await signOut()
  }

  async function closeShift() {
    if (!window.confirm('هل أنت متأكد من إغلاق الوردية؟')) return
    const saved = await saveNow()
    if (!saved) {
      alert('تعذر حفظ بيانات الوردية قبل الإغلاق. تأكد من الأرقام والإنترنت وجرّب تاني.')
      return
    }
    const { error } = await supabase
      .from('shifts')
      .update({ status: 'closed', end_time: new Date().toISOString() })
      .eq('id', shift.id)
    if (error) {
      alert('تعذر إغلاق الوردية: ' + error.message)
      return
    }
    setShift(prev => (prev ? { ...prev, status: 'closed' } : null))
    await signOut()
  }

  function normalizePhone(phone) {
    return toLatinDigits(phone)
  }

  function getNetworkInfo(phone) {
    const clean = normalizePhone(phone).replace(/\s/g, '')
    if (!clean) return null
    const prefix = clean.substring(0, 3)
    // ٢. لون اتصالات أخضر
    if (prefix === '010') return { name: 'Vodafone Cash', color: '#e53935', code: '*9*7*', logo: vodafoneLogo }
    if (prefix === '011') return { name: 'Etisalat Cash', color: '#1b5e20', code: '*777*1*1*', logo: etisalatLogo }
    if (prefix === '012') return { name: 'Orange Cash', color: '#e65100', code: '*9*7*', logo: orangeLogo }
    if (prefix === '015') return { name: 'WE Cash', color: '#6a1b9a', code: '*9*7*', logo: weLogo }
    return null
  }

  function generateUssdCode(networkName, phone, amount, secretPin = 'الرقم_السري') {
    const cleanPhone = normalizePhone(phone).replace(/\s/g, '')
    const cleanAmount = normalizePhone(amount).replace(/\s/g, '')
    if (networkName === 'Etisalat Cash') {
      return `*777*${secretPin}*${cleanAmount}*${cleanPhone}*${cleanPhone}#`
    }
    if (networkName === 'Orange Cash') {
      return `#7115*${cleanPhone}*${cleanAmount}#`
    }
    if (networkName === 'WE Cash') {
      return `*551*${cleanPhone}*${cleanAmount}#`
    }
    // Vodafone Cash (default)
    return `*9*7*${cleanPhone}*${cleanAmount}#`
  }

  function handleTransfer(walletIndex) {
    const sim = sims[walletIndex]
    if (!sim) { alert('مفيش رقم شريحة — روح قسم الشرائح وسجل الرقم أول'); return }
    setTransferWallet(walletIndex)
    setTransferPhone('')
    setTransferAmount('')
    setTransferCommission('')
    setEditingTransferComm(null)
    setPendingTransfer(null)
    loadTransfers(walletIndex)
  }

  async function saveTransferCommission(transferId, rawValue) {
    const commNum = roundMoney(rawValue === '' ? 0 : Number(rawValue))
    if (!Number.isFinite(commNum) || commNum < 0) {
      alert('العمولة لا يمكن أن تكون بالسالب')
      return
    }
    const { data, error } = await supabase
      .from('transfers')
      .update({ commission: commNum })
      .eq('id', transferId)
      .select('id, commission')
      .single()
    if (error || !data) {
      alert('تعذر حفظ العمولة: ' + (error?.message || 'خطأ غير معروف'))
      return
    }
    setTransfers(prev => prev.map(t => (t.id === transferId ? { ...t, commission: data.commission } : t)))
    setEditingTransferComm(null)
    pushNotification(`💵 تم تحديث العمولة: ${commNum} ج`, 'success')
  }

  async function initiateCall() {
    if (isSlotArchived(transferWallet)) {
      alert('هذه الشريحة محفوظة (غير مركّبة حالياً في الموبايل) — أعد تركيبها على SIM 1 أو SIM 2 أولاً.')
      return
    }
    const amountNum = Number(transferAmount)
    if (!transferAmount || !(amountNum > 0)) { alert('اكتب مبلغاً أكبر من صفر'); return }
    if (!transferPhone) { alert('اكتب رقم المستلم'); return }
    const sim = sims[transferWallet]
    const network = getNetworkInfo(sim)
    if (!network) { alert('رقم الشريحة مش معروف'); return }

    let secretPin = ''
    if (network.name === 'Etisalat Cash') {
      secretPin = window.prompt('من فضلك أدخل الرقم السري لمحفظة اتصالات كاش (PIN):')
      if (!secretPin) return // Cancel the operation if PIN is empty or canceled
    }

    if (isCalling) return
    setIsCalling(true)

    // 1. Create pending transfer in DB FIRST (before USSD)
    const autoSendComm = calculateCommission(amountNum, branchCommission, 'send')
    const effectiveSendComm = transferCommission !== '' ? Math.max(0, roundMoney(transferCommission)) : autoSendComm

    const { data: saved, error } = await supabase.from('transfers').insert({
      shift_id: shift.id, employee_id: profile.id,
      wallet_index: transferWallet,
      from_number: sim,
      to_number: normalizePhone(transferPhone),
      amount: roundMoney(amountNum),
      commission: effectiveSendComm,
      network: network.name,
      status: 'pending',
    }).select().single()

    if (error || !saved) {
      alert('فشل في إنشاء التحويل: ' + (error?.message || 'خطأ غير معروف'))
      setIsCalling(false)
      return
    }

    setTransfers([saved, ...transfers])
    setPendingTransfer({ ...saved, network })
    localStorage.setItem('pendingTransfer', JSON.stringify(saved))
    localStorage.setItem('transferWalletIndex', transferWallet)
    
    // Clear recipient number and transfer amount fields immediately so user can input next transfer
    setTransferPhone('')
    setTransferAmount('')
    setTransferCommission('')

    // 2. Execute USSD
    const normalizedPhone = normalizePhone(transferPhone)
    const normalizedAmount = normalizePhone(transferAmount)
    const ussdCode = generateUssdCode(network.name, normalizedPhone, normalizedAmount, secretPin)

    console.log('[USSD_DIAG] normalizedPhone:', JSON.stringify(normalizedPhone), 'type:', typeof normalizedPhone)
    console.log('[USSD_DIAG] normalizedAmount:', JSON.stringify(normalizedAmount), 'type:', typeof normalizedAmount)
    console.log('[USSD_DIAG] ussdCode:', JSON.stringify(ussdCode), 'length:', ussdCode.length)
    console.log('[USSD_DIAG] charCodes:', [...ussdCode].map(c => c.charCodeAt(0)))

    if (window.Capacitor?.isNativePlatform()) {
      try {
        const status = await Phone.getDialerStatus?.() || await Phone.isDefaultDialer()
        if (!status.isDefault) {
          const proceed = window.confirm(
            'التطبيق مش مفعّل كتطبيق اتصال افتراضي.\n' +
            'هنحاول التحويل على أي حال — فعّل "تفعيل التحويل التلقائي" للنتيجة الأفضل.\n\n' +
            'تكمل؟'
          )
          if (!proceed) return
        }
        const result = await Phone.sendUssd({
          code: ussdCode,
          simSlot: transferWallet,
          physicalSlot: physicalSlots[transferWallet] ?? -1,
        })
        if (result.fallback) {
          pushNotification('تم إرسال كود USSD — في انتظار تأكيد SMS', 'info', 'ussd_pending')
        } else if (result.response) {
          pushNotification('رد الشبكة: ' + result.response, 'info', 'ussd_pending')
        }
      } catch (err) {
        // Mark transfer as failed
        await supabase.from('transfers').update({ status: 'failed' }).eq('id', saved.id)
        setTransfers(prev => prev.map(t => t.id === saved.id ? { ...t, status: 'failed' } : t))
        alert('فشل تنفيذ التحويل: ' + (err.message || err))
        setPendingTransfer(null)
      } finally {
        setIsCalling(false)
      }
      return
    }

    window.open(`tel:${encodeURIComponent(ussdCode)}`, '_blank')
    setIsCalling(false)
  }

  // Manual confirm — for when SMS matching fails or transfer is ambiguous
  async function confirmTransferManually(transferId) {
    const sim = sims[transferWallet]
    const result = await manualConfirmTransfer({
      transferId,
      shiftId: shift.id,
      simNumber: sim,
      walletIndex: transferWallet,
      wallets: latestStateRef.current.wallets,
    })
    if (result) {
      setTransfers(prev => prev.map(t => t.id === transferId ? { ...t, status: 'completed', completed_at: result.completed_at || new Date().toISOString() } : t))
      applyWalletBalance(transferWallet, {
        type: 'transfer_sent',
        amount: result.amount,
        serviceFee: result.service_fee,
      })
      pushNotification('✅ تم تأكيد التحويل يدوياً', 'success')
    } else {
      loadTransfers(transferWallet)
    }
    setPendingTransfer(null)
    localStorage.removeItem('pendingTransfer')
    localStorage.removeItem('transferWalletIndex')
  }

  // Cancel a pending transfer
  async function cancelTransfer(transferId) {
    const { error } = await supabase.from('transfers').update({ status: 'failed' }).eq('id', transferId)
    if (error) {
      alert('تعذر إلغاء التحويل: ' + error.message)
      return
    }
    setTransfers(prev => prev.map(t => t.id === transferId ? { ...t, status: 'failed' } : t))
    setPendingTransfer(null)
    localStorage.removeItem('pendingTransfer')
    localStorage.removeItem('transferWalletIndex')
    setTransferPhone('')
    setTransferAmount('')
  }

  function openSmsSettingsOrGuide() {
    const guide = () => alert(
      'افتح إعدادات الموبايل ← التطبيقات ← Mall Management ← الأذونات ← الرسائل القصيرة\n' +
      'وفي أجهزة شاومي/ريدمي فعّل أيضاً: أذونات أخرى ← رسائل الخدمة'
    )
    const call = Phone.openAppSettings?.()
    if (call && typeof call.catch === 'function') {
      call.catch(guide)
    } else {
      guide()
    }
  }

  function retrySmsPermission() {
    const call = Phone.requestSmsPermissions?.()
    if (!call || typeof call.then !== 'function') {
      openSmsSettingsOrGuide()
      return
    }
    call
      .then(() => {
        setSmsPermissionDenied(false)
        pushNotification('✅ تم تفعيل إذن قراءة الرسائل', 'success')
      })
      .catch(() => {
        setSmsPermissionDenied(true)
        openSmsSettingsOrGuide()
      })
  }

  async function checkWalletBalance(walletIndex) {
    const sim = sims[walletIndex]
    if (!sim) {
      alert('مفيش رقم شريحة — روح قسم الشرائح وسجل الرقم أول')
      return
    }
    if (isSlotArchived(walletIndex)) {
      alert('هذه الشريحة محفوظة (غير مركّبة حالياً في الموبايل) — أعد تركيبها على SIM 1 أو SIM 2 أولاً لتجنب تداخل الأرصدة.')
      return
    }
    const ussdCode = '*9*13#'
    const checkStartedAt = Date.now()
    pendingBalanceCheckRef.current = { walletIndex, at: checkStartedAt, ussdHandled: false }

    if (window.Capacitor?.isNativePlatform()) {
      try {
        pushNotification('جاري الاستعلام عن الرصيد...', 'info', `balance_${walletIndex}`)
        const result = await Phone.sendUssd({
          code: ussdCode,
          simSlot: walletIndex,
          physicalSlot: physicalSlots[walletIndex] ?? -1,
          silent: true,
        })

        let handledDirectly = false
        if (result && result.response) {
          const amount = extractBalanceAmount(result.response)
          if (amount !== null) {
            handledDirectly = true
            const res = applyWalletBalance(walletIndex, { type: 'balance_set', amount })
            const wName = latestStateRef.current.wallets[walletIndex]?.wallet_name || 'المحفظة'
            pendingBalanceCheckRef.current = { walletIndex, at: Date.now(), ussdHandled: true }
            if (res?.setOpening) {
              pushNotification(`✅ تم تسجيل رصيد البداية تلقائياً (${wName}): ${res.balanceAfter} جنيه`, 'success', `balance_${walletIndex}`)
            } else if (res) {
              pushNotification(`💰 تم تحديث رصيد النهاية (${wName}): ${res.balanceAfter} جنيه`, 'info', `balance_${walletIndex}`)
            }
          }
        }

        if (!handledDirectly) {
          smsPollTimersRef.current.forEach(t => clearTimeout(t))
          smsPollTimersRef.current = []
          const pollInbox = () => {
            Phone.readRecentSms?.({ sinceMs: checkStartedAt - 5000 })
              .then(async (res) => {
                if (res?.granted === false) {
                  setSmsPermissionDenied(true)
                  return
                }
                const events = JSON.parse(res?.events || '[]')
                for (const sms of events) {
                  if (sms.shiftId && sms.shiftId !== shift?.id) continue
                  await handleSmsReceived(sms)
                }
              })
              .catch(() => {})
          }
          smsPollTimersRef.current.push(setTimeout(pollInbox, 4000))
          smsPollTimersRef.current.push(setTimeout(pollInbox, 9000))
        }
      } catch (err) {
        alert('فشل الاستعلام: ' + (err.message || err))
      }
      return
    }

    window.open(`tel:${encodeURIComponent(ussdCode)}`, '_blank')
  }

  function getExpectedEndTime(startTime) {
    if (!startTime) return null
    const start = new Date(startTime)
    return new Date(start.getTime() + 8 * 60 * 60 * 1000)
  }

  const renderSwapPanel = (slotIdx) => {
    if (!swapModal || swapModal.oldIndex !== slotIdx) return null
    const trayLabel = swapModal.physicalSlot === 0 ? 'SIM 1' : 'SIM 2'
    const previewNet = getNetworkInfo(swapModal.newNumber)
    return (
      <div style={{
        marginTop: '12px',
        padding: '12px',
        borderRadius: '12px',
        backgroundColor: '#fffbeb',
        border: '2px solid #f59e0b',
      }}>
        <p style={{ margin: '0 0 6px', fontWeight: '800', fontSize: '14px', color: '#92400e' }}>
          🔄 تبديل محفظة {swapModal.oldIndex + 1} بشريحة جديدة على {trayLabel}
        </p>
        <p style={{ margin: '0 0 10px', fontSize: '12px', color: '#78350f', lineHeight: '1.6' }}>
          محفظة {swapModal.oldIndex + 1} (<span dir="ltr">{sims[swapModal.oldIndex]}</span>) هتتحفظ بكل أرقامها وعملياتها لنهاية الوردية، والشريحة الجديدة هتتسجل في <strong>محفظة {swapModal.targetIndex + 1}</strong> على <strong>{trayLabel}</strong>.
        </p>
        <input
          style={{ ...styles.input3d, textAlign: 'center', fontWeight: '700', letterSpacing: '1px' }}
          type="tel"
          inputMode="numeric"
          lang="en"
          dir="ltr"
          placeholder="01xxxxxxxxx"
          value={swapModal.newNumber}
          onChange={e => setSwapModal({ ...swapModal, newNumber: toLatinDigits(e.target.value) })}
          autoFocus
        />
        {previewNet && (
          <div style={{
            marginTop: '8px', padding: '6px 10px', borderRadius: '8px',
            backgroundColor: previewNet.color, color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
            fontWeight: '700', fontSize: '13px',
          }}>
            <img src={previewNet.logo} alt="" style={{ width: '20px', height: '20px', objectFit: 'contain' }} />
            <span>{previewNet.name}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
          <button
            type="button"
            onClick={confirmSimSwap}
            style={{
              flex: 1, padding: '10px', borderRadius: '8px', border: 'none',
              backgroundColor: '#16a34a', color: '#fff', fontWeight: '800', fontSize: '14px', cursor: 'pointer',
            }}
          >
            تأكيد التبديل
          </button>
          <button
            type="button"
            onClick={() => setSwapModal(null)}
            style={{
              padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1',
              backgroundColor: '#fff', color: '#475569', fontWeight: '700', fontSize: '14px', cursor: 'pointer',
            }}
          >
            إلغاء
          </button>
        </div>
      </div>
    )
  }

  const timeGreeting = getTimeGreeting(currentTime)

  if (loading) return <div style={styles.center}>جاري التحميل...</div>

  if (!shift) return (
    <div style={styles.container}>
      <ToastStack notifications={notifications} onDismiss={dismissNotification} />
      <div style={styles.header}>
        <button onClick={handleSignOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <span style={styles.headerGreeting}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 14, height: 14, color: '#fbbf24' }} />
            {timeGreeting.greeting}
          </span>
          <p style={styles.headerName}>{profile?.name}</p>
          <p style={styles.headerBranch}>{profile?.branches?.name}</p>
        </div>
      </div>
      <div style={styles.startContainer}>
        <div style={styles.welcomeBox}>
          <div style={styles.welcomePill}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 16, height: 16, color: '#f59e0b' }} />
            <span>{timeGreeting.greeting}{profile?.name ? `، ${profile.name}` : ''}</span>
          </div>
          <p style={styles.welcomeWish}>{timeGreeting.wish}</p>
        </div>
        <p style={styles.startDate}>{currentTime.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
        <p style={styles.startTime}>{currentTime.toLocaleTimeString('ar-EG-u-nu-latn')}</p>
        {todayShiftCount > 0 && (
          <p style={{ fontSize: '15px', fontWeight: '700', color: todayShiftCount >= 3 ? C.red : 'var(--slate-600)', margin: 0 }}>
            {todayShiftCount >= 3
              ? 'وصلت للحد الأقصى — 3 ورديات في اليوم'
              : `ورديات اليوم المكتملة: ${todayShiftCount} / 3`}
          </p>
        )}
        <button
          style={{ ...styles.startBtn, opacity: todayShiftCount >= 3 ? 0.5 : 1, cursor: todayShiftCount >= 3 ? 'not-allowed' : 'pointer' }}
          onClick={startShift}
          disabled={todayShiftCount >= 3}
        >
          بدء الوردية
        </button>
      </div>
    </div>
  )

  if (transferWallet !== null) {
    const sim = sims[transferWallet]
    const network = getNetworkInfo(sim)
    const wallet = wallets[transferWallet]
    const autoSendComm = calculateCommission(transferAmount, branchCommission, 'send')
    const effectiveSendComm = transferCommission !== '' ? roundMoney(transferCommission) : autoSendComm
    const transferAmtNum = roundMoney(transferAmount)

    return (
      <div style={styles.container}>
        <ToastStack notifications={notifications} onDismiss={dismissNotification} />
        <div style={styles.header}>
          <button onClick={() => { setTransferWallet(null); setTransferAmount(''); setTransferPhone(''); setTransferCommission(''); setEditingTransferComm(null); setPendingTransfer(null) }} style={styles.logoutBtn}>رجوع</button>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '20px' }}>تحويل أموال</p>
        </div>

        {/* Quick Switch Wallets Tab Bar */}
        <div style={{
          display: 'flex',
          gap: '8px',
          overflowX: 'auto',
          padding: '10px 15px',
          backgroundColor: '#fff',
          borderBottom: '1px solid #e0e0e0',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
        }}>
          {wallets.map((w, idx) => {
            const walletSim = sims[idx]
            const walletNetwork = getNetworkInfo(walletSim)
            if (!walletSim) return null // Hide wallets that do not have a SIM number registered

            const isActive = transferWallet === idx
            return (
              <button
                key={idx}
                onClick={() => handleTransfer(idx)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: '20px',
                  border: isActive ? `2px solid ${walletNetwork?.color || '#000'}` : '1px solid #e0e0e0',
                  backgroundColor: isActive ? `${walletNetwork?.color}10` : '#f5f5f5',
                  color: isActive ? (walletNetwork?.color || '#000') : '#555',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  boxShadow: isActive ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                }}
              >
                {walletNetwork?.logo && (
                  <img src={walletNetwork.logo} alt="" style={{ width: '18px', height: '18px', objectFit: 'contain' }} />
                )}
                <span>{w.wallet_name}</span>
                {physicalSlots[idx] === 0 && <span style={{ fontSize: '11px', opacity: 0.85 }}>(SIM 1)</span>}
                {physicalSlots[idx] === 1 && <span style={{ fontSize: '11px', opacity: 0.85 }}>(SIM 2)</span>}
                {isSlotArchived(idx) && <span style={{ fontSize: '11px', opacity: 0.85 }}>🔒</span>}
              </button>
            )
          })}
        </div>

        <div style={styles.transferContainer}>

          {/* لوجو الشركة بلونها */}
          <div style={{ ...styles.networkBadge, backgroundColor: network?.color || C.blue }}>
            {network?.logo && (
              <img src={network.logo} alt={network.name}
                style={{ width: '90px', height: '90px', objectFit: 'contain', marginBottom: '10px' }} />
            )}
            <p style={{ color: '#fff', fontSize: '14px', opacity: 0.8, margin: 0 }}>بيتبعت من</p>
            <p style={styles.networkName}>{network?.name}</p>
            <p style={styles.simNumber}>{sim}</p>
          </div>

          {/* ٣. البداية والنهاية والفرق — كل واحدة في بوكس */}
          <div style={{ display: 'flex', gap: '10px' }}>
            <div style={styles.walletInfoBox}>
              <p style={styles.walletInfoLabel}>البداية</p>
              <p style={styles.walletInfoValue}>{wallet?.opening || 0}</p>
            </div>
            <div style={styles.walletInfoBox}>
              <p style={styles.walletInfoLabel}>النهاية</p>
              <p style={styles.walletInfoValue}>
                {wallet?.closing !== '' && wallet?.closing != null ? wallet.closing : (wallet?.opening || 0)}
              </p>
            </div>
            <div style={{ ...styles.walletInfoBox, backgroundColor: '#e8f5e9' }}>
              <p style={styles.walletInfoLabel}>الفرق</p>
              <p style={{ ...styles.walletInfoValue, color: '#2e7d32' }}>
                {roundMoney(Number(wallet?.closing !== '' && wallet?.closing != null ? wallet.closing : (wallet?.opening || 0)) - (Number(wallet?.opening) || 0))}
              </p>
            </div>
          </div>

          {/* شاشة التحويل للشرائح الشغالة فقط — المحفوظة للعرض أو إعادة التركيب */}
          {isSlotArchived(transferWallet) ? (
            <div style={{
              backgroundColor: '#f8fafc',
              border: '2px solid #cbd5e1',
              borderRadius: '14px',
              padding: '16px',
              textAlign: 'center',
            }}>
              <p style={{ margin: '0 0 8px', fontWeight: '800', fontSize: '16px', color: '#334155' }}>
                🔒 هذه الشريحة محفوظة (متشالة من الموبايل)
              </p>
              <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#64748b', lineHeight: '1.6' }}>
                رصيدها وعملياتها محفوظة لنهاية الوردية بدون أي تداخل مع الشرائح الجديدة. يمكنك مراجعة العمليات بالأسفل أو إعادة تركيبها في الموبايل:
              </p>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => assignPhysicalSlot(transferWallet, 0)}
                  style={{
                    flex: 1, padding: '10px', borderRadius: '8px', border: 'none',
                    backgroundColor: '#2e7d32', color: '#fff', fontWeight: '700', fontSize: '14px', cursor: 'pointer',
                  }}
                >
                  تركيب في SIM 1
                </button>
                <button
                  type="button"
                  onClick={() => assignPhysicalSlot(transferWallet, 1)}
                  style={{
                    flex: 1, padding: '10px', borderRadius: '8px', border: 'none',
                    backgroundColor: '#1565c0', color: '#fff', fontWeight: '700', fontSize: '14px', cursor: 'pointer',
                  }}
                >
                  تركيب في SIM 2
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* خانة المبلغ كبيرة */}
              <div>
                <label style={styles.transferLabel}>المبلغ</label>
                <NumericInput style={styles.transferInputLarge} placeholder="0"
                  value={transferAmount} onValueChange={setTransferAmount} />
              </div>

              {/* خانة الرقم كبيرة */}
              <div>
                <label style={styles.transferLabel}>رقم المستلم</label>
                <input style={styles.transferInputLarge} type="tel" inputMode="numeric" lang="en" dir="ltr" placeholder="01xxxxxxxxx"
                  value={transferPhone} onChange={e => setTransferPhone(toLatinDigits(e.target.value))} />
              </div>

              {/* عمولة الإرسال */}
              <div>
                <label style={styles.transferLabel}>عمولة الإرسال (جنيه)</label>
                <NumericInput
                  style={{ ...styles.transferInputLarge, fontSize: '20px', padding: '12px' }}
                  placeholder={autoSendComm > 0 ? `تلقائي: ${autoSendComm}` : '0 (اختياري)'}
                  value={transferCommission}
                  onValueChange={setTransferCommission}
                />
                <p style={{ fontSize: '12px', color: 'var(--slate-500)', marginTop: '4px', textAlign: 'right' }}>
                  قاعدة الفرع للإرسال: {formatCommissionRule(branchCommission, 'send')}
                </p>
              </div>

              {/* ملخص التحصيل من العميل */}
              {transferAmtNum > 0 && (
                <div style={{ backgroundColor: '#eef2ff', border: '2px solid var(--primary)', borderRadius: '12px', padding: '12px 14px' }}>
                  <p style={{ margin: '0 0 6px', fontWeight: '800', fontSize: '14px', color: 'var(--primary)' }}>ملخص التحصيل من العميل</p>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', marginBottom: '4px' }}>
                    <span style={{ color: '#555' }}>مبلغ التحويل</span>
                    <span dir="ltr" style={{ fontWeight: '700' }}>{transferAmtNum} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', marginBottom: '6px' }}>
                    <span style={{ color: '#555' }}>عمولة الإرسال</span>
                    <span dir="ltr" style={{ fontWeight: '700' }}>{effectiveSendComm} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', borderTop: '1px solid #c7d2fe', paddingTop: '6px' }}>
                    <span style={{ fontWeight: '800', color: '#1e1b4b' }}>المطلوب تحصيله من العميل كاش</span>
                    <span dir="ltr" style={{ fontWeight: '800', color: '#1e1b4b' }}>{roundMoney(transferAmtNum + effectiveSendComm)} ج</span>
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#64748b' }}>
                    أضف مصاريف الشبكة إن وُجدت حتى لا يحدث عجز.
                  </p>
                </div>
              )}

              {/* كود التحويل */}
              {transferAmount && transferPhone && (
                <div style={{ ...styles.ussdBox, border: `2px dashed ${C.blue}` }}>
                  <p style={styles.ussdLabel}>كود التحويل</p>
                  <p style={{ ...styles.ussdCode, color: C.blue }}>
                    {generateUssdCode(network?.name, transferPhone, transferAmount)}
                  </p>
                </div>
              )}

              {/* Commission Override Toggle (for Receive) */}
              <div style={{ backgroundColor: cashCommission ? '#e8f5e9' : '#f5f5f5', border: `2px solid ${cashCommission ? '#4caf50' : '#ccc'}`, borderRadius: '12px', padding: '14px', marginBottom: '10px', transition: 'all 0.3s' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ fontSize: '15px', fontWeight: 'bold', color: cashCommission ? '#2e7d32' : '#666' }}>
                    تعديل عمولة الاستقبال مؤقتاً
                  </label>
                  <button onClick={() => setCashCommission(!cashCommission)}
                    style={{ width: '52px', height: '28px', borderRadius: '14px', border: 'none', cursor: 'pointer',
                      backgroundColor: cashCommission ? '#4caf50' : '#ccc', position: 'relative', transition: 'background-color 0.3s' }}>
                    <span style={{ position: 'absolute', top: '3px', width: '22px', height: '22px', borderRadius: '50%', backgroundColor: '#fff', transition: 'left 0.3s',
                      left: cashCommission ? '27px' : '3px', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
                  </button>
                </div>
                <p style={{ fontSize: '12px', color: '#64748b', marginTop: '6px' }}>
                  قاعدة الفرع للاستقبال: {formatCommissionRule(branchCommission, 'receive')}
                </p>
                {cashCommission && (
                  <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <label style={{ fontSize: '14px', color: '#555' }}>مبلغ العمولة:</label>
                    <NumericInput value={commissionRate} onValueChange={setCommissionRate}
                      style={{ width: '90px', padding: '8px 10px', border: '2px solid #4caf50', borderRadius: '8px', fontSize: '16px', fontWeight: 'bold' }} />
                    <span style={{ fontSize: '14px', color: '#555' }}>جنيه</span>
                  </div>
                )}
                {cashCommission && (
                  <p style={{ fontSize: '12px', color: '#666', marginTop: '8px' }}>
                    ℹ️ تتسجل العمولة في سجل العملية فقط (بدون تكرارها في حركات الدرج لتجنب العجز).
                  </p>
                )}
              </div>

              {/* زرار الاتصال — يظهر فقط لو مفيش تحويل معلق */}
              {!pendingTransfer && (
                <button style={{ ...styles.transferBtn, opacity: isCalling ? 0.6 : 1, cursor: isCalling ? 'wait' : 'pointer' }} onClick={initiateCall} disabled={isCalling}>
                  <PhoneIcon style={{ width: 26, height: 26 }} />
                  <span style={{ fontSize: '22px', fontWeight: 'bold', marginRight: '10px' }}>
                    {isCalling ? 'جاري الاتصال...' : 'اتصل للتحويل'}
                  </span>
                </button>
              )}

              {/* تحويل معلق — في انتظار تأكيد SMS */}
              {pendingTransfer && (
                <div style={styles.confirmBox}>
                  <p style={{ fontWeight: 'bold', fontSize: '18px', color: '#333', marginBottom: '8px', textAlign: 'center' }}>
                    ⏳ في انتظار تأكيد SMS...
                  </p>
                  <p style={{ textAlign: 'center', color: '#555', marginBottom: '16px', fontSize: '16px' }}>
                    {pendingTransfer.amount} جنيه ← {pendingTransfer.to_number}
                  </p>
                  <p style={{ textAlign: 'center', color: '#888', fontSize: '13px', marginBottom: '16px' }}>
                    التحويل هيتأكد تلقائياً لما الرسالة توصل
                  </p>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button style={{ ...styles.confirmYesBtn }} onClick={() => confirmTransferManually(pendingTransfer.id)}>
                      تأكيد يدوي
                    </button>
                    <button style={{ ...styles.confirmNoBtn }} onClick={() => cancelTransfer(pendingTransfer.id)}>
                      إلغاء التحويل
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* العمليات السابقة (مجمعة حسب الشريحة) */}
          {transfers.length > 0 && (
            <div>
              <h3 style={styles.transferHistoryTitle}>العمليات السابقة</h3>
              {Object.entries(
                transfers.reduce((acc, t) => {
                  const key = t.from_number || 'غير محدد';
                  if (!acc[key]) acc[key] = [];
                  acc[key].push(t);
                  return acc;
                }, {})
              ).map(([simNumber, simTransfers]) => (
                <div key={simNumber} style={{ marginBottom: '25px' }}>
                  <div style={{ backgroundColor: '#e3f2fd', padding: '8px 12px', borderRadius: '8px', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px', border: `1px solid ${C.blue}40` }}>
                    <PhoneIcon style={{ width: 18, height: 18, color: C.blue }} />
                    <p style={{ margin: 0, fontWeight: 'bold', fontSize: '15px', color: C.blue }}>شريحة رقم: <span style={{ direction: 'ltr', display: 'inline-block' }}>{simNumber}</span></p>
                  </div>
                  {simTransfers.map(t => {
                    const statusColors = {
                      pending: '#ff9800',
                      completed: '#4caf50',
                      ambiguous: '#f44336',
                      failed: '#9e9e9e',
                    }
                    const statusLabels = {
                      pending: '⏳ معلق',
                      completed: 'مكتمل',
                      ambiguous: 'يحتاج مراجعة',
                      failed: 'فشل',
                    }
                    const isSent = t.is_receive !== true
                    const directionBadge = isSent
                      ? { label: 'صادر', bg: '#fff1f2', color: '#be123c', border: '#fecdd3' }
                      : { label: 'وارد', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' }
                    const borderColor = statusColors[t.status] || C.blue
                    const isExpanded = expandedSmsId === t.id
                    return (
                      <div key={t.id} style={{ ...styles.transferHistoryCard, boxShadow: `inset -4px 0 0 ${borderColor}, var(--shadow-sm)`, marginBottom: '10px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ display: 'inline-block', padding: '2px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold', marginBottom: '6px',
                              backgroundColor: directionBadge.bg, color: directionBadge.color, border: `1px solid ${directionBadge.border}` }}>
                              {directionBadge.label}
                            </div>
                            <p style={styles.transferHistoryRow}>{isSent ? 'إلى' : 'من'}: <span style={styles.transferHistoryVal}>{isSent ? t.to_number : t.from_number}</span></p>
                            <p style={styles.transferHistoryRow}>المبلغ: <span style={{ ...styles.transferHistoryVal, color: isSent ? '#c62828' : '#2e7d32' }}>{isSent ? '-' : '+'}{t.amount} جنيه</span></p>
                            {t.service_fee > 0 && (
                              <p style={styles.transferHistoryRow}>رسوم الخدمة: <span style={{ ...styles.transferHistoryVal, color: '#c62828' }}>{t.service_fee} جنيه</span></p>
                            )}
                            {Number(t.commission) > 0 && (
                              <p style={styles.transferHistoryRow}>العمولة: <span style={{ ...styles.transferHistoryVal, color: '#2e7d32' }}>{t.commission} جنيه</span></p>
                            )}
                            {t.status === 'completed' && shift?.status === 'open' && (
                              editingTransferComm?.id === t.id ? (
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '6px' }}>
                                  <NumericInput
                                    value={editingTransferComm.value}
                                    onValueChange={val => setEditingTransferComm({ id: t.id, value: val })}
                                    placeholder="0"
                                    style={{ width: '80px', padding: '4px 6px', border: '1.5px solid var(--primary)', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold' }}
                                  />
                                  <button type="button" onClick={() => saveTransferCommission(t.id, editingTransferComm.value)}
                                    style={{ padding: '4px 10px', backgroundColor: '#4caf50', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}>
                                    حفظ
                                  </button>
                                  <button type="button" onClick={() => setEditingTransferComm(null)}
                                    style={{ padding: '4px 8px', backgroundColor: '#e2e8f0', color: '#475569', border: 'none', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>
                                    إلغاء
                                  </button>
                                </div>
                              ) : (
                                <button type="button" onClick={() => setEditingTransferComm({ id: t.id, value: Number(t.commission) > 0 ? String(t.commission) : '' })}
                                  style={{ marginTop: '6px', padding: '3px 8px', backgroundColor: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '6px', fontSize: '12px', color: 'var(--primary)', fontWeight: 'bold', cursor: 'pointer' }}>
                                  {Number(t.commission) > 0 ? 'تعديل العمولة' : 'إضافة عمولة'}
                                </button>
                              )
                            )}
                            <p style={styles.transferHistoryRow}>الوقت: <span style={styles.transferHistoryVal}>
                              {new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}
                            </span></p>
                            <p style={{ fontSize: '14px', fontWeight: 'bold', color: borderColor, marginTop: '4px' }}>
                              {statusLabels[t.status] || t.status}
                              {t.completed_at && ` — ${new Date(t.completed_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}`}
                            </p>
                            
                            {/* View SMS Button */}
                            {t.status === 'completed' && (t.sms_transactions?.body || t.sms_transactions?.[0]?.body) && (
                              <button onClick={() => setExpandedSmsId(isExpanded ? null : t.id)}
                                style={{ marginTop: '8px', padding: '4px 8px', backgroundColor: '#f0f0f0', border: '1px solid #ccc', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                {isExpanded ? 'إخفاء الرسالة' : 'عرض رسالة التأكيد'}
                              </button>
                            )}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {(t.status === 'ambiguous' || t.status === 'pending') && (
                              <button onClick={() => confirmTransferManually(t.id)}
                                style={{ padding: '6px 12px', backgroundColor: '#4caf50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' }}>
                                تأكيد
                              </button>
                            )}
                            {t.status !== 'completed' && (
                              <button onClick={async () => {
                                if (!window.confirm('حذف العملية؟')) return
                                const { error } = await supabase.from('transfers').delete().eq('id', t.id)
                                if (error) {
                                  alert('تعذر حذف العملية: ' + error.message)
                                  return
                                }
                                setTransfers(transfers.filter(x => x.id !== t.id))
                              }} style={styles.deleteTransferBtn} aria-label="حذف"><TrashIcon /></button>
                            )}
                          </div>
                        </div>
                        {/* Expanded SMS Body */}
                        {isExpanded && (t.sms_transactions?.body || t.sms_transactions?.[0]?.body) && (
                          <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#fff9c4', border: '1px solid #fff59d', borderRadius: '8px', fontSize: '13px', color: '#555', lineHeight: '1.4' }}>
                            {t.sms_transactions?.body || t.sms_transactions?.[0]?.body}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  const sections = [
    { key: 'fawry', label: 'الفوري' },
    { key: 'drawer', label: 'الدرج' },
    { key: 'wallets', label: 'المحافظ' },
    { key: 'instagram', label: 'انستا' },
    { key: 'sims', label: 'الشرائح' },
  ]

  const expectedEnd = getExpectedEndTime(shift?.start_time)

  return (
    <div style={styles.container}>
      <ToastStack notifications={notifications} onDismiss={dismissNotification} />
      <div style={styles.header}>
        <button onClick={handleSignOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <span style={styles.headerGreeting}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 14, height: 14, color: '#fbbf24' }} />
            {timeGreeting.greeting}
          </span>
          <p style={styles.headerName}>{profile?.name}</p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
            {lastSaved && (
              <span style={styles.savedPill}>
                <CheckCircleIcon style={{ width: 13, height: 13 }} /> محفوظ
              </span>
            )}
            <p style={{ ...styles.headerBranch, margin: 0 }}>{profile?.branches?.name}</p>
          </div>
        </div>
      </div>

      <div style={styles.shiftInfoBar}>
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>بدأ الوردية</p>
          <p style={styles.shiftInfoValue}>
            {shift?.start_time ? new Date(shift.start_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : '--'}
          </p>
        </div>
        <div style={{ width: '1px', backgroundColor: 'rgba(255,255,255,0.3)' }} />
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>موعد التسليم</p>
          <p style={{ ...styles.shiftInfoValue, color: '#ffd54f' }}>
            {expectedEnd ? expectedEnd.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : '--'}
          </p>
        </div>
        <div style={{ width: '1px', backgroundColor: 'rgba(255,255,255,0.3)' }} />
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>الحالة</p>
          <p style={{ ...styles.shiftInfoValue, color: shift?.status === 'open' ? '#6ee7b7' : '#fca5a5' }}>
            <StatusLabel open={shift?.status === 'open'} />
          </p>
        </div>
      </div>

      {/* USSD enable banner hidden */}

      <div className="app-tabs" style={styles.tabs}>
        {sections.map(s => (
          <button key={s.key} onClick={() => setActiveSection(s.key)}
            style={{ ...styles.tab, ...(activeSection === s.key ? styles.activeTab : {}) }}>
            {s.label}
          </button>
        ))}
      </div>

      <div key={activeSection} style={styles.content}>

        {activeSection === 'fawry' && (
          <div>
            <h3 style={styles.sectionTitle}>الفوري</h3>
            {fawry.map((machine, i) => (
              <div key={i} style={styles.card}>
                <p style={styles.machineName}>{machine.machine_name}</p>
                <div style={styles.row}>
             {['opening', 'additions', 'collections', 'closing'].map(field => (
                    <div key={field} style={styles.fieldGroup}>
                      <label style={styles.label}>
                        {field === 'opening' ? 'البداية' : field === 'additions' ? 'إضافة' : field === 'collections' ? 'تحصيل' : 'النهاية'}
                      </label>
                      {/* ٦. input 3D */}
                      <NumericInput style={styles.input3d} value={machine[field]}
                        onValueChange={val => updateFawry(i, field, val)} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeSection === 'drawer' && (
          <div>
            <h3 style={styles.sectionTitle}>الدرج</h3>
            <div style={styles.card}>
              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>البداية</label>
                  <NumericInput style={styles.input3d} value={drawerOpening} onValueChange={setDrawerOpening} />
                </div>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>النهاية</label>
                  <NumericInput style={styles.input3d} value={drawerClosing} onValueChange={setDrawerClosing} />
                </div>
              </div>
            </div>

            <h3 style={styles.sectionTitle}>حركات الدرج</h3>
            <div style={styles.card}>
              <div style={styles.row}>
                <select style={{ ...styles.input3d, flex: 1 }} value={newMovement.type}
                  onChange={e => setNewMovement({ ...newMovement, type: e.target.value })}>
                  <option value="in">داخل الدرج</option>
                  <option value="out">خارج الدرج</option>
                </select>
                <NumericInput style={{ ...styles.input3d, flex: 1 }} placeholder="المبلغ"
                  value={newMovement.amount} onValueChange={val => setNewMovement({ ...newMovement, amount: val })} />
              </div>
              <input style={{ ...styles.input3d, marginTop: '10px' }} placeholder="الوصف"
                value={newMovement.description} onChange={e => setNewMovement({ ...newMovement, description: e.target.value })} />
              <button style={styles.addBtn} onClick={addMovement}>إضافة</button>
            </div>

            {movements.map(m => (
              <div key={m.id}>
                {editingMovement?.id === m.id ? (
                  <div style={styles.card}>
                    <div style={styles.row}>
                      <select style={{ ...styles.input3d, flex: 1 }} value={editingMovement.type}
                        onChange={e => setEditingMovement({ ...editingMovement, type: e.target.value })}>
                        <option value="in">داخل الدرج</option>
                        <option value="out">خارج الدرج</option>
                      </select>
                      <NumericInput style={{ ...styles.input3d, flex: 1 }} value={editingMovement.amount}
                        onValueChange={val => setEditingMovement({ ...editingMovement, amount: val })} />
                    </div>
                    <input style={{ ...styles.input3d, marginTop: '10px' }} value={editingMovement.description}
                      onChange={e => setEditingMovement({ ...editingMovement, description: e.target.value })} />
                    <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                      <button style={styles.saveEditBtn} onClick={saveEditMovement}>حفظ</button>
                      <button style={styles.cancelBtn} onClick={() => setEditingMovement(null)}>إلغاء</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ ...styles.card, boxShadow: `inset -4px 0 0 ${m.type === 'in' ? C.blue : C.red}, var(--shadow-sm)`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <p style={{ fontWeight: 'bold', color: m.type === 'in' ? C.blue : C.red, fontSize: '16px' }}>
                        {m.type === 'in' ? <><ArrowDownIcon /> داخل</> : <><ArrowUpIcon /> خارج</>} — {m.amount} جنيه
                      </p>
                      <p style={{ color: '#666', fontSize: '14px' }}>{m.description}</p>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button style={styles.editBtn} onClick={() => setEditingMovement({ ...m })}>تعديل</button>
                      <button style={styles.deleteBtn} onClick={() => deleteMovement(m.id)}>حذف</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {activeSection === 'wallets' && (
          <div>
            <h3 style={styles.sectionTitle}>المحافظ</h3>
            {smsPermissionDenied && (
              <div style={{
                backgroundColor: '#fff8e1',
                border: '2px solid #ffc107',
                borderRadius: '12px',
                padding: '12px 14px',
                marginBottom: '12px',
                color: '#795548',
                fontSize: '13px',
                lineHeight: '1.6',
              }}>
                <p style={{ margin: '0 0 8px', fontWeight: 'bold', color: '#e65100' }}>
                  ⚠️ إذن قراءة الرسائل القصيرة (SMS) غير مفعّل — لذلك لن يتم سحب الرصيد أو تأكيد التحويلات تلقائياً.
                </p>
                <p style={{ margin: '0 0 10px' }}>
                  في أجهزة شاومي/ريدمي فعّل أيضاً: <strong>أذونات أخرى ← رسائل الخدمة</strong>.
                </p>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={retrySmsPermission}
                    style={{
                      flex: 1, padding: '8px 10px', borderRadius: '8px', border: 'none',
                      backgroundColor: '#f57c00', color: '#fff', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer',
                    }}
                  >
                    تفعيل الإذن
                  </button>
                  <button
                    type="button"
                    onClick={openSmsSettingsOrGuide}
                    style={{
                      flex: 1, padding: '8px 10px', borderRadius: '8px', border: '1px solid #f57c00',
                      backgroundColor: '#fff', color: '#e65100', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer',
                    }}
                  >
                    فتح الإعدادات
                  </button>
                </div>
              </div>
            )}
            {wallets.map((wallet, i) => {
              const sim = sims[i]
              const phys = physicalSlots[i]
              const hasData = !!sim || wallet.opening !== '' || wallet.closing !== '' || phys != null
              if (i >= INITIAL_VISIBLE_SLOTS && !showMoreSims && !hasData) return null
              const network = getNetworkInfo(sim)
              const archived = isSlotArchived(i)
              const physBadge = !sim
                ? null
                : phys === 0
                  ? { label: 'SIM 1', bg: '#e8f5e9', color: '#2e7d32', border: '#a5d6a7' }
                  : phys === 1
                    ? { label: 'SIM 2', bg: '#e3f2fd', color: '#1565c0', border: '#90caf9' }
                    : { label: '🔒 محفوظة', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' }
              return (
                <div key={i} style={{
                  ...styles.card,
                  backgroundColor: archived ? '#f8fafc' : '#fff',
                  boxShadow: `inset -4px 0 0 ${archived ? '#94a3b8' : (network?.color || C.blue)}, 0 4px 15px ${archived ? '#94a3b8' : (network?.color || C.blue)}25`,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <p style={{ ...styles.machineName, margin: 0 }}>{wallet.wallet_name}</p>
                      {physBadge && (
                        <span style={{
                          padding: '2px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: '700',
                          backgroundColor: physBadge.bg, color: physBadge.color, border: `1px solid ${physBadge.border}`,
                        }}>
                          {physBadge.label}
                        </span>
                      )}
                    </div>
                    {sim ? (
                      <div style={{ backgroundColor: archived ? '#64748b' : (network?.color || C.blue), padding: '6px 14px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {network?.logo && <img src={network.logo} alt="" style={{ width: '22px', height: '22px', objectFit: 'contain' }} />}
                        <span dir="ltr" style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold' }}>{sim}</span>
                      </div>
                    ) : (
                      <span style={{ fontSize: '13px', color: '#aaa' }}>مفيش رقم</span>
                    )}
                  </div>
                  <div style={styles.row}>
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>البداية</label>
                      <NumericInput style={styles.input3d} value={wallet.opening}
                        onValueChange={val => updateWallet(i, 'opening', val)} />
                    </div>
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>النهاية</label>
                      <div style={{ ...styles.input3d, backgroundColor: '#ecfdf5', border: '1.5px solid #a7f3d0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '700', color: '#047857' }}>
                        {wallet.closing !== '' && wallet.closing != null ? wallet.closing : (wallet.opening || 0)}
                      </div>
                    </div>
                  </div>
                  {archived ? (
                    <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button
                          type="button"
                          style={{ ...styles.walletTransferBtn, marginTop: 0, flex: 1, backgroundColor: '#475569' }}
                          onClick={() => handleTransfer(i)}
                        >
                          📋 عرض العمليات
                        </button>
                        <button
                          type="button"
                          style={{ ...styles.walletTransferBtn, marginTop: 0, flex: 1, backgroundColor: '#0284c7' }}
                          onClick={() => setReattachIndex(reattachIndex === i ? null : i)}
                        >
                          ↩️ إعادة تركيب
                        </button>
                      </div>
                      {reattachIndex === i && (
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <button
                            type="button"
                            onClick={() => assignPhysicalSlot(i, 0)}
                            style={{
                              flex: 1, padding: '8px', borderRadius: '8px', border: 'none',
                              backgroundColor: '#2e7d32', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: 'pointer',
                            }}
                          >
                            تركيب في SIM 1
                          </button>
                          <button
                            type="button"
                            onClick={() => assignPhysicalSlot(i, 1)}
                            style={{
                              flex: 1, padding: '8px', borderRadius: '8px', border: 'none',
                              backgroundColor: '#1565c0', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: 'pointer',
                            }}
                          >
                            تركيب في SIM 2
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button style={{ ...styles.walletTransferBtn, marginTop: 0, flex: 1, backgroundColor: network?.color || C.blue }}
                          onClick={() => handleTransfer(i)}>
                          <PhoneIcon /> تحويل
                        </button>
                        <button style={{ ...styles.walletTransferBtn, marginTop: 0, flex: 1, backgroundColor: '#475569' }}
                          onClick={() => checkWalletBalance(i)}>
                          <WalletIcon /> استعلام الرصيد
                        </button>
                      </div>
                      {(phys === 0 || phys === 1) && (
                        <button
                          type="button"
                          onClick={() => startSimSwap(i)}
                          style={{
                            width: '100%', padding: '9px 12px', borderRadius: '10px',
                            border: '1.5px solid #f59e0b', backgroundColor: '#fffbeb',
                            color: '#b45309', fontWeight: '800', fontSize: '13px', cursor: 'pointer',
                          }}
                        >
                          🔄 شريحة خلصت — تبديل بشريحة جديدة
                        </button>
                      )}
                      {renderSwapPanel(i)}
                    </div>
                  )}
                </div>
              )
            })}
            <button
              type="button"
              onClick={() => setShowMoreSims(prev => !prev)}
              style={{
                width: '100%', padding: '12px', borderRadius: '12px',
                border: '2px dashed var(--primary)', backgroundColor: '#eef2ff',
                color: 'var(--primary)', fontWeight: '800', fontSize: '15px',
                cursor: 'pointer', marginTop: '4px',
              }}
            >
              {showMoreSims ? 'إخفاء المحافظ الإضافية' : 'عرض المزيد (+5 محافظ)'}
            </button>
          </div>
        )}

        {activeSection === 'instagram' && (
          <div>
            <h3 style={styles.sectionTitle}>Instapay</h3>
            <div style={styles.card}>
              <p style={{ fontWeight: 'bold', fontSize: '16px', color: C.blue, marginBottom: '12px' }}>الرصيد</p>
              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>البداية</label>
                  <NumericInput style={styles.input3d} value={instagram.opening}
                    onValueChange={val => setInstagram({ ...instagram, opening: val })} />
                </div>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>النهاية</label>
                  <div style={{ ...styles.input3d, backgroundColor: '#ecfdf5', border: '1.5px solid #a7f3d0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '700', color: '#047857' }}>
                    {(Number(instagram.opening || 0) + instapayTransactions.reduce((sum, t) => sum + (t.type === 'out' ? -Number(t.amount || 0) : Number(t.amount || 0)), 0))}
                  </div>
                </div>
              </div>
            </div>

            <h3 style={{ ...styles.sectionTitle, marginTop: '8px' }}>
              {instapayType === 'out' ? 'تسجيل عملية إرسال' : 'تسجيل عملية استقبال'}
            </h3>
            <div style={styles.card}>
              <div style={{ display: 'flex', gap: '10px', marginBottom: '15px' }}>
                <button
                  type="button"
                  style={{
                    flex: 1,
                    padding: '10px',
                    borderRadius: '8px',
                    border: 'none',
                    fontWeight: 'bold',
                    fontSize: '15px',
                    cursor: 'pointer',
                    backgroundColor: instapayType === 'in' ? C.green : '#f1f5f9',
                    color: instapayType === 'in' ? '#fff' : '#475569',
                    boxShadow: instapayType === 'in' ? '0 4px 10px rgba(16, 185, 129, 0.28)' : 'none',
                    transition: 'all 0.2s'
                  }}
                  onClick={() => setInstapayType('in')}
                >
                  <ArrowDownIcon /> استقبال أموال
                </button>
                <button
                  type="button"
                  style={{
                    flex: 1,
                    padding: '10px',
                    borderRadius: '8px',
                    border: 'none',
                    fontWeight: 'bold',
                    fontSize: '15px',
                    cursor: 'pointer',
                    backgroundColor: instapayType === 'out' ? C.red : '#f1f5f9',
                    color: instapayType === 'out' ? '#fff' : '#475569',
                    boxShadow: instapayType === 'out' ? '0 4px 10px rgba(244, 63, 94, 0.28)' : 'none',
                    transition: 'all 0.2s'
                  }}
                  onClick={() => {
                    setInstapayType('out');
                    setAddCommissionToDrawer(false);
                  }}
                >
                  <ArrowUpIcon /> إرسال أموال
                </button>
              </div>

              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>المبلغ</label>
                  <NumericInput style={styles.input3d} placeholder="0"
                    value={newInstapay.amount} onValueChange={val => setNewInstapay({ ...newInstapay, amount: val })} />
                </div>
                <div style={{ flex: 2 }}>
                  <label style={styles.label}>{instapayType === 'out' ? 'اسم المستلم' : 'اسم المرسل'}</label>
                  <input style={styles.input3d} type="text" placeholder={instapayType === 'out' ? 'اسم المستلم' : 'اسم العميل'}
                    value={newInstapay.sender_name} onChange={e => setNewInstapay({ ...newInstapay, sender_name: e.target.value })} />
                </div>
              </div>
              <input style={{ ...styles.input3d, marginTop: '10px' }} type="tel" inputMode="numeric" lang="en" dir="ltr" placeholder={instapayType === 'out' ? 'رقم المستلم' : 'رقم العميل'}
                value={newInstapay.phone} onChange={e => setNewInstapay({ ...newInstapay, phone: toLatinDigits(e.target.value) })} />
              
              {instapayType === 'in' && (
                <div style={{ marginTop: '12px', padding: '10px', backgroundColor: '#f9f9f9', borderRadius: '8px', border: '1px dashed #ccc' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '14px', color: '#333' }}>
                    <input
                      type="checkbox"
                      checked={addCommissionToDrawer}
                      onChange={e => setAddCommissionToDrawer(e.target.checked)}
                      style={{ width: '18px', height: '18px' }}
                    />
                    <span>تسجيل عمولة كاش</span>
                  </label>
                  {addCommissionToDrawer && (
                    <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <label style={{ fontSize: '13px', color: '#666' }}>قيمة العمولة (جنيه):</label>
                        <NumericInput
                          style={{ ...styles.input3d, width: '90px', minHeight: '34px', padding: '4px 8px', margin: 0 }}
                          value={instapayCommission}
                          onValueChange={setInstapayCommission}
                        />
                      </div>
                      <p style={{ margin: 0, fontSize: '12px', color: '#64748b' }}>
                        تتسجل العمولة في سجل العملية بدون تكرارها في حركات الدرج.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <input style={{ ...styles.input3d, marginTop: '10px' }} placeholder="ملاحظة (اختياري)"
                value={newInstapay.note} onChange={e => setNewInstapay({ ...newInstapay, note: e.target.value })} />
              <button style={styles.addBtn} onClick={addInstapayTransaction}>إضافة عملية</button>
            </div>

            {instapayTransactions.length > 0 && (
              <div style={{ ...styles.card, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <p style={{ color: '#666', fontSize: '15px' }}>إجمالي الاستقبال</p>
                  <p style={{ fontSize: '26px', fontWeight: 'bold', color: C.green }}>
                    {instapayTransactions.filter(t => t.type !== 'out').reduce((sum, t) => sum + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                  </p>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px' }}>
                  <p style={{ color: '#666', fontSize: '15px' }}>إجمالي الإرسال</p>
                  <p style={{ fontSize: '26px', fontWeight: 'bold', color: C.red }}>
                    {instapayTransactions.filter(t => t.type === 'out').reduce((sum, t) => sum + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                  </p>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', borderTop: '1px solid #ccc', paddingTop: '10px' }}>
                  <p style={{ color: '#666', fontSize: '15px', fontWeight: 'bold' }}>الصافي</p>
                  {(() => {
                    const net = instapayTransactions.reduce((sum, t) => sum + (t.type === 'out' ? -Number(t.amount) : Number(t.amount)), 0);
                    return (
                      <p style={{ fontSize: '26px', fontWeight: 'bold', color: net >= 0 ? C.green : C.red }}>
                        {net.toLocaleString('en-US')} جنيه
                      </p>
                    );
                  })()}
                </div>
              </div>
            )}

            {instapayTransactions.map(t => (
              <div key={t.id}>
                {editingInstapay?.id === t.id ? (
                  <div style={styles.card}>
                    <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
                      <select style={{ ...styles.input3d, flex: 1 }} value={editingInstapay.type || 'in'}
                        onChange={e => setEditingInstapay({ ...editingInstapay, type: e.target.value })}>
                        <option value="in">استقبال</option>
                        <option value="out">إرسال</option>
                      </select>
                    </div>
                    <div style={styles.row}>
                      <div style={styles.fieldGroup}>
                        <label style={styles.label}>المبلغ</label>
                        <NumericInput style={styles.input3d} value={editingInstapay.amount}
                          onValueChange={val => setEditingInstapay({ ...editingInstapay, amount: val })} />
                      </div>
                      <div style={{ flex: 2 }}>
                        <label style={styles.label}>{editingInstapay.type === 'out' ? 'اسم المستلم' : 'اسم المرسل'}</label>
                        <input style={styles.input3d} value={editingInstapay.sender_name}
                          onChange={e => setEditingInstapay({ ...editingInstapay, sender_name: e.target.value })} />
                      </div>
                    </div>
                    <div style={styles.row}>
                      <div style={{ flex: 1 }}>
                        <label style={styles.label}>الرقم</label>
                        <input style={styles.input3d} type="tel" inputMode="numeric" lang="en" dir="ltr" value={editingInstapay.phone || ''}
                          onChange={e => setEditingInstapay({ ...editingInstapay, phone: toLatinDigits(e.target.value) })} />
                      </div>
                      {editingInstapay.type !== 'out' && (
                        <div style={{ flex: 1 }}>
                          <label style={styles.label}>العمولة</label>
                          <NumericInput style={styles.input3d} value={editingInstapay.commission || 0}
                            onValueChange={val => setEditingInstapay({ ...editingInstapay, commission: val })} />
                        </div>
                      )}
                    </div>
                    <input style={{ ...styles.input3d, marginTop: '10px' }} value={editingInstapay.note || ''}
                      onChange={e => setEditingInstapay({ ...editingInstapay, note: e.target.value })} />
                    <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                      <button style={styles.saveEditBtn} onClick={saveEditInstapay}>حفظ</button>
                      <button style={styles.cancelBtn} onClick={() => setEditingInstapay(null)}>إلغاء</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ 
                    ...styles.card, 
                    boxShadow: `inset -4px 0 0 ${t.type === 'out' ? C.red : C.green}, var(--shadow-sm)`, 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center' 
                  }}>
                    <div>
                      <p style={{ fontWeight: 'bold', color: t.type === 'out' ? C.red : C.green, fontSize: '20px' }}>
                        {t.type === 'out' ? <><ArrowUpIcon /> إرسال</> : <><ArrowDownIcon /> استقبال</>} — {Number(t.amount).toLocaleString('en-US')} جنيه
                      </p>
                      {t.sender_name && <p style={{ color: '#555', fontSize: '15px' }}>{t.type === 'out' ? 'إلى:' : 'من:'} {t.sender_name}</p>}
                      {t.phone && <p style={{ color: '#555', fontSize: '15px' }}>رقم: {t.phone}</p>}
                      {t.commission > 0 && <p style={{ color: '#2e7d32', fontWeight: 'bold', fontSize: '14px' }}>عمولة كاش: {t.commission} جنيه</p>}
                      {t.note && <p style={{ color: '#888', fontSize: '14px' }}>{t.note}</p>}
                      <p style={{ color: '#aaa', fontSize: '13px' }}>{new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</p>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button style={styles.editBtn} onClick={() => setEditingInstapay({ ...t })}>تعديل</button>
                      <button style={styles.deleteBtn} onClick={() => deleteInstapayTransaction(t.id)}>حذف</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {activeSection === 'sims' && (
          <div>
            <h3 style={styles.sectionTitle}>أرقام الشرائح</h3>
            <p style={{ fontSize: '13px', color: '#475569', backgroundColor: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '10px', padding: '10px 12px', marginBottom: '12px', lineHeight: '1.6' }}>
              تقدر تبدّل الشرائح في الموبايل خلال الوردية: سجّل الشريحة الجديدة في خانة فاضية وحدد مكانها (<strong>SIM 1</strong> أو <strong>SIM 2</strong>) — الشرائح القديمة بتفضل محفوظة بكل أرقامها لحد نهاية الوردية.
            </p>
            {(showMoreSims ? sims : sims.slice(0, INITIAL_VISIBLE_SLOTS)).map((sim, i) => {
              const network = getNetworkInfo(sim)
              const isEditing = editingSim === i
              const phys = physicalSlots[i]
              return (
                <div key={i} style={{ ...styles.card, boxShadow: `inset -4px 0 0 ${network?.color || C.blue}, var(--shadow-sm)` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                    <label style={{ fontSize: '15px', fontWeight: 'bold', color: C.blue }}>شريحة {i + 1} — محفظة {i + 1}</label>
                    {network && (
                      <div style={{ backgroundColor: network.color, padding: '5px 14px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <img src={network.logo} alt={network.name} style={{ width: '22px', height: '22px', objectFit: 'contain' }} />
                        <span style={{ color: '#fff', fontSize: '13px', fontWeight: 'bold' }}>{network.name}</span>
                      </div>
                    )}
                  </div>
                  {isEditing ? (
                    <div>
                      <input style={styles.input3d} type="text" inputMode="numeric" lang="en" dir="ltr" placeholder="مثال: 01012345678"
                        value={editingSimValue}
                        onChange={e => {
                          const normalized = toLatinDigits(e.target.value).replace(/\s/g, '')
                          setEditingSimValue(normalized)
                          if (normalized.length >= 11) {
                            const dupIdx = findDuplicateSimSlot(normalized, i)
                            if (dupIdx !== -1) {
                              pushNotification(`⚠️ الرقم ده مسجّل بالفعل في محفظة ${dupIdx + 1} — استخدم «إعادة تركيب» بدل التكرار`, 'warning', 'sim_dup')
                              return
                            }
                            const currentSims = latestStateRef.current.sims
                            const currentPhys = latestStateRef.current.physicalSlots
                            const nextPhysVal = getAutoPhysicalSlot(i, normalized, currentSims, currentPhys)
                            supabase.from('sim_numbers').upsert(
                              { shift_id: shift.id, slot_number: i + 1, sim_number: normalized, physical_slot: nextPhysVal },
                              { onConflict: 'shift_id,slot_number' }
                            ).then(({ error }) => {
                              if (error) {
                                pushNotification('⚠️ تعذر حفظ رقم الشريحة: ' + error.message, 'warning', 'sim_error')
                              }
                            })
                            const nextSims = [...currentSims]; nextSims[i] = normalized
                            const nextPhys = [...currentPhys]; nextPhys[i] = nextPhysVal
                            latestStateRef.current = { ...latestStateRef.current, sims: nextSims, physicalSlots: nextPhys }
                            setSims(nextSims)
                            setPhysicalSlots(nextPhys)
                          }
                        }}
                        autoFocus />
                      {getNetworkInfo(editingSimValue) && (
                        <div style={{ marginTop: '10px', padding: '14px', borderRadius: '10px', backgroundColor: getNetworkInfo(editingSimValue).color, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
                          <img src={getNetworkInfo(editingSimValue).logo} alt="" style={{ width: '40px', height: '40px', objectFit: 'contain' }} />
                          <span style={{ color: '#fff', fontWeight: 'bold', fontSize: '18px' }}>{getNetworkInfo(editingSimValue).name}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '10px', marginTop: '12px' }}>
                        <button style={styles.saveEditBtn} onClick={async () => { await saveSim(i, editingSimValue); setEditingSim(null) }}>حفظ</button>
                        <button style={styles.cancelBtn} onClick={() => setEditingSim(null)}>إلغاء</button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                        <p dir="ltr" style={{ fontSize: '20px', fontWeight: 'bold', color: sim ? '#333' : '#aaa', minWidth: 0 }}>{sim || 'اضغط إضافة'}</p>
                        <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                          <button style={styles.editBtn} onClick={() => { setEditingSim(i); setEditingSimValue(sim) }}>{sim ? 'تعديل' : 'إضافة'}</button>
                          {sim && <button style={styles.deleteBtn} onClick={() => deleteSim(i)}>حذف</button>}
                        </div>
                      </div>
                      {sim && (
                        <div style={{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
                          {[
                            { val: 0, label: 'SIM 1', activeBg: '#2e7d32', activeBorder: '#2e7d32' },
                            { val: 1, label: 'SIM 2', activeBg: '#1565c0', activeBorder: '#1565c0' },
                            { val: null, label: 'محفوظة (متشالة)', activeBg: '#475569', activeBorder: '#475569' },
                          ].map(opt => {
                            const isActive = opt.val === null ? (phys !== 0 && phys !== 1) : phys === opt.val
                            return (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => assignPhysicalSlot(i, opt.val)}
                                style={{
                                  flex: 1,
                                  minWidth: '92px',
                                  padding: '6px 8px',
                                  borderRadius: '8px',
                                  fontSize: '12px',
                                  fontWeight: '700',
                                  cursor: 'pointer',
                                  border: `1.5px solid ${isActive ? opt.activeBorder : '#cbd5e1'}`,
                                  backgroundColor: isActive ? opt.activeBg : '#f8fafc',
                                  color: isActive ? '#fff' : '#475569',
                                }}
                              >
                                {opt.label}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {sim && (phys === 0 || phys === 1) && (
                        <button
                          type="button"
                          onClick={() => startSimSwap(i)}
                          style={{
                            width: '100%', marginTop: '8px', padding: '9px 12px', borderRadius: '10px',
                            border: '1.5px solid #f59e0b', backgroundColor: '#fffbeb',
                            color: '#b45309', fontWeight: '800', fontSize: '13px', cursor: 'pointer',
                          }}
                        >
                          🔄 شريحة خلصت — تبديل بشريحة جديدة
                        </button>
                      )}
                      {renderSwapPanel(i)}
                    </div>
                  )}
                </div>
              )
            })}
            <button
              type="button"
              onClick={() => setShowMoreSims(prev => !prev)}
              style={{
                width: '100%', padding: '12px', borderRadius: '12px',
                border: '2px dashed var(--primary)', backgroundColor: '#eef2ff',
                color: 'var(--primary)', fontWeight: '800', fontSize: '15px',
                cursor: 'pointer', marginTop: '4px',
              }}
            >
              {showMoreSims ? 'إخفاء الشرائح الإضافية' : 'عرض المزيد (+5 شرائح)'}
            </button>
          </div>
        )}
      </div>

      {shift?.status === 'open' && (
        <div style={styles.footer}>
          <button style={styles.saveBtn} onClick={saveNow}>حفظ الآن</button>
          <button style={styles.closeBtn} onClick={closeShift}>إغلاق الوردية</button>
        </div>
      )}
    </div>
  )
}

const C = {
  blue: 'var(--primary)',
  red: 'var(--danger)',
  green: 'var(--success)',
  white: '#ffffff',
  bg: 'var(--slate-50)',
}

const styles = {
  container: {
    maxWidth: '500px',
    margin: '0 auto',
    paddingBottom: '110px',
    direction: 'rtl',
    backgroundColor: '#f1f5f9',
    minHeight: '100dvh',
    boxShadow: '0 0 40px rgba(15, 23, 42, 0.06)',
  },
  center: {
    textAlign: 'center',
    marginTop: '80px',
    fontSize: '18px',
    fontWeight: '700',
    color: 'var(--slate-500)',
  },
  header: {
    background: 'linear-gradient(135deg, #0b1020 0%, #1e1b4b 100%)',
    color: C.white,
    padding: 'max(16px, env(safe-area-inset-top)) 16px 16px 16px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    boxShadow: 'var(--shadow-md)',
  },
  headerGreeting: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    fontSize: '12px',
    fontWeight: '600',
    color: '#e0e7ff',
    marginBottom: '2px',
  },
  headerName: { fontWeight: '700', fontSize: '17px', margin: 0, lineHeight: 1.3 },
  welcomeBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    textAlign: 'center',
  },
  welcomePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '7px',
    padding: '7px 16px',
    borderRadius: '999px',
    backgroundColor: '#eef2ff',
    border: '1px solid #c7d2fe',
    color: '#312e81',
    fontSize: '15px',
    fontWeight: '700',
  },
  welcomeWish: {
    margin: 0,
    fontSize: '13.5px',
    fontWeight: '500',
    color: 'var(--slate-500)',
  },
  headerBranch: { fontSize: '12.5px', color: 'var(--slate-300)', margin: '2px 0 0 0', fontWeight: '500' },
  savedPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11.5px',
    fontWeight: '700',
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    color: '#6ee7b7',
    border: '1px solid rgba(110, 231, 183, 0.3)',
  },
  logoutBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    color: C.white,
    padding: '8px 16px',
    borderRadius: '999px',
    cursor: 'pointer',
    minHeight: '40px',
    fontSize: '13.5px',
    fontWeight: '600',
    transition: 'var(--transition)',
  },
  shiftInfoBar: {
    backgroundColor: '#161a3d',
    padding: '12px 16px',
    display: 'flex',
    justifyContent: 'space-around',
    alignItems: 'center',
    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
    fontVariantNumeric: 'tabular-nums',
  },
  shiftInfoItem: { textAlign: 'center' },
  shiftInfoLabel: { color: 'var(--slate-300)', fontSize: '11.5px', margin: 0, marginBottom: '3px', fontWeight: '600' },
  shiftInfoValue: { color: C.white, fontSize: '14.5px', fontWeight: '700', margin: 0, fontVariantNumeric: 'tabular-nums' },
  tabs: {
    display: 'flex',
    overflowX: 'auto',
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    borderBottom: '1px solid var(--slate-200)',
    padding: '8px 10px',
    gap: '6px',
    position: 'sticky',
    top: 0,
    zIndex: 100,
    boxShadow: '0 4px 12px -4px rgba(15, 23, 42, 0.06)',
  },
  tab: {
    flex: 1,
    padding: '10px 14px',
    minHeight: '42px',
    border: 'none',
    backgroundColor: '#f1f5f9',
    cursor: 'pointer',
    fontSize: '13.5px',
    whiteSpace: 'nowrap',
    color: 'var(--slate-600)',
    fontWeight: '700',
    borderRadius: '11px',
    transition: 'var(--transition)',
  },
  activeTab: {
    color: '#fff',
    background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
    boxShadow: '0 4px 12px -2px rgba(79, 70, 229, 0.35)',
  },
  content: { padding: '18px 14px', animation: 'fadeInUp 0.32s cubic-bezier(0.22, 1, 0.36, 1)' },
  sectionTitle: { fontSize: '16px', fontWeight: '700', marginBottom: '14px', color: 'var(--slate-900)', lineHeight: 1.4, paddingInlineStart: '10px', borderInlineStart: '3.5px solid var(--primary)' },
  card: {
    backgroundColor: '#fff',
    borderRadius: '16px',
    padding: '16px',
    marginBottom: '14px',
    boxShadow: '0 2px 10px -3px rgba(15, 23, 42, 0.07), 0 1px 3px rgba(15, 23, 42, 0.04)',
    border: '1px solid var(--slate-200)',
    transition: 'var(--transition)',
  },
  machineName: { fontWeight: '700', fontSize: '15.5px', margin: '0 0 12px 0', color: 'var(--slate-800)' },
  row: { display: 'flex', gap: '10px', flexWrap: 'wrap' },
  fieldGroup: { flex: 1, minWidth: '80px' },
  label: { display: 'block', fontSize: '12.5px', color: 'var(--slate-500)', marginBottom: '5px', fontWeight: '600' },
  input3d: {
    width: '100%',
    height: '48px',
    padding: '10px 12px',
    fontSize: '17px',
    borderRadius: '12px',
    border: '1.5px solid var(--slate-200)',
    textAlign: 'center',
    outline: 'none',
    boxSizing: 'border-box',
    backgroundColor: '#f8fafc',
    fontWeight: '700',
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--slate-900)',
    transition: 'var(--transition)',
  },
  input: {
    width: '100%',
    padding: '12px 16px',
    fontSize: '16px',
    borderRadius: 'var(--radius-md)',
    border: '2px solid var(--slate-200)',
    textAlign: 'right',
    outline: 'none',
    boxSizing: 'border-box',
    transition: 'var(--transition)',
  },
  addBtn: {
    marginTop: '16px',
    width: '100%',
    padding: '14px',
    backgroundColor: 'var(--primary)',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    fontSize: '16px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 4px 12px rgba(79, 70, 229, 0.2)',
    transition: 'var(--transition)',
  },
  editBtn: {
    padding: '8px 16px',
    backgroundColor: 'var(--primary-light)',
    color: 'var(--primary)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: '700',
    transition: 'var(--transition)',
  },
  deleteBtn: {
    padding: '8px 16px',
    backgroundColor: 'var(--danger-light)',
    color: 'var(--danger)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: '700',
    transition: 'var(--transition)',
  },
  saveEditBtn: {
    flex: 1,
    padding: '12px',
    backgroundColor: 'var(--primary)',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    fontSize: '15px',
    fontWeight: '700',
  },
  cancelBtn: {
    flex: 1,
    padding: '12px',
    backgroundColor: 'var(--slate-200)',
    color: 'var(--slate-700)',
    border: 'none',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    fontSize: '15px',
    fontWeight: '700',
  },
  footer: {
    position: 'fixed',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    padding: '12px 16px calc(12px + env(safe-area-inset-bottom, 0px))',
    display: 'flex',
    gap: '10px',
    boxShadow: '0 -6px 24px rgba(15, 23, 42, 0.08)',
    borderTop: '1px solid var(--slate-200)',
    maxWidth: '500px',
    margin: '0 auto',
    zIndex: 999,
  },
  saveBtn: {
    flex: 1,
    padding: '13px',
    background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
    color: C.white,
    border: 'none',
    borderRadius: '13px',
    fontSize: '15px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 6px 16px -4px rgba(79, 70, 229, 0.38)',
  },
  closeBtn: {
    flex: 1,
    padding: '13px',
    background: 'linear-gradient(135deg, #e11d48 0%, #f43f5e 100%)',
    color: C.white,
    border: 'none',
    borderRadius: '13px',
    fontSize: '15px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 6px 16px -4px rgba(225, 29, 72, 0.34)',
  },
  startContainer: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '72vh',
    gap: '18px',
    margin: '24px 16px',
    padding: '32px 24px',
    backgroundColor: '#fff',
    borderRadius: '22px',
    border: '1px solid var(--slate-200)',
    boxShadow: 'var(--shadow-lg)',
    animation: 'fadeInUp 0.5s cubic-bezier(0.22, 1, 0.36, 1)',
  },
  startDate: { fontSize: '16px', color: 'var(--slate-500)', fontWeight: '600', textAlign: 'center' },
  startTime: { fontSize: '42px', color: 'var(--slate-900)', fontWeight: '800', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' },
  startBtn: {
    padding: '16px 56px',
    background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)',
    color: C.white,
    border: 'none',
    borderRadius: '16px',
    fontSize: '18px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 12px 28px -6px rgba(79, 70, 229, 0.45)',
    transition: 'var(--transition)',
  },
  walletTransferBtn: {
    marginTop: '14px',
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '48px',
    padding: '12px',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    fontSize: '15px',
    cursor: 'pointer',
    fontWeight: '700',
    transition: 'var(--transition)',
    boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
  },
  transferContainer: { padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: '16px', animation: 'fadeInUp 0.4s ease-out' },
  networkBadge: {
    borderRadius: 'var(--radius-lg)',
    padding: '24px 20px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    boxShadow: 'var(--shadow-lg)',
  },
  networkName: { color: C.white, fontSize: '22px', fontWeight: '800', margin: '8px 0' },
  simNumber: { color: C.white, fontSize: '16px', opacity: 0.9, margin: 0, fontWeight: '700' },
  walletInfoBox: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '12px 10px',
    textAlign: 'center',
    boxShadow: 'var(--shadow-sm)',
    border: '1px solid var(--slate-200)',
  },
  walletInfoLabel: { fontSize: '13px', color: 'var(--slate-500)', marginBottom: '4px', fontWeight: '700' },
  walletInfoValue: { fontSize: '22px', fontWeight: '800', color: 'var(--slate-900)', margin: 0 },
  transferLabel: { display: 'block', fontSize: '14px', color: 'var(--slate-700)', marginBottom: '8px', fontWeight: '700' },
  transferInputLarge: {
    width: '100%',
    padding: '16px',
    fontSize: '24px',
    borderRadius: 'var(--radius-md)',
    border: '2.5px solid var(--slate-200)',
    textAlign: 'center',
    outline: 'none',
    boxSizing: 'border-box',
    backgroundColor: '#fff',
    fontWeight: '800',
    color: 'var(--slate-900)',
    transition: 'var(--transition)',
  },
  ussdBox: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    textAlign: 'center',
    boxShadow: 'var(--shadow-sm)',
  },
  ussdLabel: { fontSize: '13px', color: 'var(--slate-500)', marginBottom: '6px', fontWeight: '600' },
  ussdCode: { fontSize: '20px', fontWeight: '800', letterSpacing: '2px', fontFamily: 'monospace' },
  transferBtn: {
    padding: '16px 20px',
    backgroundColor: 'var(--primary)',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    fontSize: '18px',
    cursor: 'pointer',
    fontWeight: '700',
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    boxShadow: '0 6px 16px rgba(79, 70, 229, 0.25)',
    transition: 'var(--transition)',
  },
  confirmBox: {
    backgroundColor: 'var(--warning-light)',
    borderRadius: 'var(--radius-lg)',
    padding: '20px',
    border: '2.5px solid var(--warning)',
    boxShadow: 'var(--shadow-md)',
  },
  confirmYesBtn: {
    flex: 1,
    padding: '12px',
    backgroundColor: 'var(--success)',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    fontSize: '15px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 4px 10px rgba(16, 185, 129, 0.2)',
  },
  confirmNoBtn: {
    flex: 1,
    padding: '12px',
    backgroundColor: 'var(--danger)',
    color: C.white,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    fontSize: '15px',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: '0 4px 10px rgba(244, 63, 94, 0.2)',
  },
  transferHint: { textAlign: 'center', color: 'var(--slate-500)', fontSize: '13px', marginTop: '-6px' },
  transferHistoryTitle: { fontSize: '15px', fontWeight: '800', color: 'var(--slate-800)', marginBottom: '14px' },
  transferHistoryCard: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    marginBottom: '10px',
    boxShadow: 'var(--shadow-sm)',
    border: '1px solid var(--slate-200)',
    transition: 'var(--transition)',
  },
  transferHistoryRow: { fontSize: '14px', color: 'var(--slate-600)', marginBottom: '4px' },
  transferHistoryVal: { fontWeight: '700', color: 'var(--slate-900)' },
  deleteTransferBtn: { backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--danger)', fontSize: '20px', minWidth: '44px', minHeight: '44px', display: 'grid', placeItems: 'center', borderRadius: 'var(--radius-md)', transition: 'var(--transition)' },
}