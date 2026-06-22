import { useState, useEffect, useRef } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../context/AuthContext'
import vodafoneLogo from '../assets/vodafonecash.png'
import etisalatLogo from '../assets/etisalatcash.png'
import orangeLogo from '../assets/orangcash.png'
import weLogo from '../assets/wecash.png'

export default function ShiftForm() {
  const { profile, signOut } = useAuth()
  const [shift, setShift] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeSection, setActiveSection] = useState('fawry')
  const autoSaveTimer = useRef(null)
  const [currentTime, setCurrentTime] = useState(new Date())
  const [transferWallet, setTransferWallet] = useState(null)
  const [transferAmount, setTransferAmount] = useState('')
  const [transferPhone, setTransferPhone] = useState('')
  const [transfers, setTransfers] = useState([])
  const [editingSim, setEditingSim] = useState(null)
  const [editingSimValue, setEditingSimValue] = useState('')

  const [fawry, setFawry] = useState([
    { machine_name: 'فوري رئيسي', opening: '', additions: '', collections: '', closing: '' },
    { machine_name: 'فوري هواء', opening: '', additions: '', collections: '', closing: '' },
    { machine_name: 'كاش اوت', opening: '', additions: '', collections: '', closing: '' },
    { machine_name: 'ممكن 1', opening: '', additions: '', collections: '', closing: '' },
    { machine_name: 'ممكن 2', opening: '', additions: '', collections: '', closing: '' },
  ])

  const [drawerOpening, setDrawerOpening] = useState('')
  const [drawerClosing, setDrawerClosing] = useState('')
  const [movements, setMovements] = useState([])
  const [newMovement, setNewMovement] = useState({ type: 'in', amount: '', description: '' })
  const [editingMovement, setEditingMovement] = useState(null)

  const [wallets, setWallets] = useState([
    { wallet_name: 'محفظة 1', opening: '', closing: '' },
    { wallet_name: 'محفظة 2', opening: '', closing: '' },
    { wallet_name: 'محفظة 3', opening: '', closing: '' },
    { wallet_name: 'محفظة 4', opening: '', closing: '' },
    { wallet_name: 'محفظة 5', opening: '', closing: '' },
  ])

  const [instagram, setInstagram] = useState({ opening: '', closing: '' })
  const [instapayTransactions, setInstapayTransactions] = useState([])
  const [newInstapay, setNewInstapay] = useState({ sender_name: '', amount: '', note: '', phone: '' })
  const [editingInstapay, setEditingInstapay] = useState(null)
  const [sims, setSims] = useState(['', '', '', '', ''])
  const [lastSaved, setLastSaved] = useState(null)

  useEffect(() => {
  if (!shift?.id || shift?.status !== 'open') return
  const interval = setInterval(() => {
    saveNow()
  }, 30000) // كل 30 ثانية
  return () => clearInterval(interval)
}, [shift?.id, fawry, drawerOpening, drawerClosing, wallets, instagram, sims])

  useEffect(() => {
    openOrGetShift()
    const timer = setInterval(() => setCurrentTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

 useEffect(() => {
  if (!shift?.id || shift?.status !== 'open') return
  if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
  autoSaveTimer.current = setTimeout(async () => {
    const results = await Promise.all([
      ...fawry.map(machine =>
        supabase.from('fawry').upsert(
          { ...machine, shift_id: shift.id },
          { onConflict: 'shift_id,machine_name' }
        )
      ),
      supabase.from('drawer').upsert(
        { shift_id: shift.id, opening: Number(drawerOpening) || 0, closing: Number(drawerClosing) || 0 },
        { onConflict: 'shift_id' }
      ),
      ...wallets.map(wallet =>
        supabase.from('wallets').upsert(
          { ...wallet, shift_id: shift.id },
          { onConflict: 'shift_id,wallet_name' }
        )
      ),
      supabase.from('instagram').upsert(
        { ...instagram, shift_id: shift.id },
        { onConflict: 'shift_id' }
      ),
      ...sims.map((sim, i) =>
        supabase.from('sim_numbers').upsert(
          { shift_id: shift.id, slot_number: i + 1, sim_number: sim },
          { onConflict: 'shift_id,slot_number' }
        )
      ),
    ])
    const hasError = results.some(r => r.error)
    if (!hasError) {
      setLastSaved(new Date())
      setTimeout(() => setLastSaved(null), 2000)
    }
  }, 1500)
}, [shift?.id, fawry, drawerOpening, drawerClosing, wallets, instagram, sims])

async function openOrGetShift() {
  setLoading(true)
  const today = new Date().toISOString().split('T')[0]
  const { data: existing } = await supabase
    .from('shifts')
    .select('*')
    .eq('employee_id', profile.id)
    .eq('date', today)
    .order('start_time', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (existing) {
    setShift(existing)
    if (existing.status === 'open') {
      await loadShiftData(existing.id)
    }
  }
  setLoading(false)
}

async function startShift() {
  const today = new Date().toISOString().split('T')[0]
  const { data: newShift, error } = await supabase
    .from('shifts')
    .upsert(
      { employee_id: profile.id, branch_id: profile.branch_id, date: today, start_time: new Date().toISOString(), status: 'open' },
      { onConflict: 'employee_id,date' }
    )
    .select().single()
  if (!error) setShift(newShift)
}

  async function loadShiftData(shiftId) {
    const [fawryData, drawerData, movementsData, walletsData, instaData, simsData, instapayData] = await Promise.all([
      supabase.from('fawry').select('*').eq('shift_id', shiftId),
      supabase.from('drawer').select('*').eq('shift_id', shiftId).maybeSingle(),
      supabase.from('drawer_movements').select('*').eq('shift_id', shiftId),
      supabase.from('wallets').select('*').eq('shift_id', shiftId),
      supabase.from('instagram').select('*').eq('shift_id', shiftId).maybeSingle(),
      supabase.from('sim_numbers').select('*').eq('shift_id', shiftId).order('slot_number'),
      supabase.from('instapay_transactions').select('*').eq('shift_id', shiftId).order('created_at', { ascending: false }),
    ])

    if (fawryData.data?.length) setFawry(fawryData.data)
    if (drawerData.data) {
      setDrawerOpening(drawerData.data.opening || '')
      setDrawerClosing(drawerData.data.closing || '')
    }
    if (movementsData.data?.length) setMovements(movementsData.data)
    if (walletsData.data?.length) {
      const defaultWallets = [
        { wallet_name: 'محفظة 1', opening: '', closing: '' },
        { wallet_name: 'محفظة 2', opening: '', closing: '' },
        { wallet_name: 'محفظة 3', opening: '', closing: '' },
        { wallet_name: 'محفظة 4', opening: '', closing: '' },
        { wallet_name: 'محفظة 5', opening: '', closing: '' },
      ]
      const merged = defaultWallets.map(def => {
        const found = walletsData.data.find(w => w.wallet_name === def.wallet_name)
        return found || def
      })
      setWallets(merged)
    }
    if (instaData.data) setInstagram(instaData.data)

    // ٢. حفظ الشرائح — دايماً نحمل من Supabase مباشرة
    const arr = ['', '', '', '', '']
    const simsToLoad = simsData.data?.length ? simsData.data : []
    simsToLoad.forEach(s => { arr[s.slot_number - 1] = s.sim_number || '' })
    setSims(arr)

    if (instapayData.data?.length) setInstapayTransactions(instapayData.data)
  }

  function updateFawry(i, field, value) { const u = [...fawry]; u[i][field] = value; setFawry(u) }
  function updateWallet(i, field, value) { const u = [...wallets]; u[i][field] = value; setWallets(u) }

  // ١. حفظ الشريحة مباشرة بدون alert
async function saveSim(i, value) {
  const normalized = value.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
  const u = [...sims]
  u[i] = normalized
  setSims(u)
  
  console.log('saving sim:', shift?.id, i + 1, normalized)
  
  const { error } = await supabase.from('sim_numbers').upsert(
    { shift_id: shift?.id, slot_number: i + 1, sim_number: normalized },
    { onConflict: 'shift_id,slot_number' }
  )
  
  console.log('sim save error:', error)
}

  async function deleteSim(i) {
    if (!window.confirm('هل تريد حذف رقم الشريحة؟')) return
    const u = [...sims]; u[i] = ''; setSims(u)
    await supabase.from('sim_numbers').upsert(
      { shift_id: shift.id, slot_number: i + 1, sim_number: '' },
      { onConflict: 'shift_id,slot_number' }
    )
  }

  async function addMovement() {
    if (!newMovement.amount) return
    const { data } = await supabase.from('drawer_movements')
      .insert({ ...newMovement, shift_id: shift.id }).select().single()
    setMovements([...movements, data])
    setNewMovement({ type: 'in', amount: '', description: '' })
  }

  async function deleteMovement(id) {
    if (!window.confirm('هل تريد حذف هذه الحركة؟')) return
    await supabase.from('drawer_movements').delete().eq('id', id)
    setMovements(movements.filter(m => m.id !== id))
  }

  async function saveEditMovement() {
    const { data } = await supabase.from('drawer_movements')
      .update({ type: editingMovement.type, amount: editingMovement.amount, description: editingMovement.description })
      .eq('id', editingMovement.id).select().single()
    setMovements(movements.map(m => m.id === data.id ? data : m))
    setEditingMovement(null)
  }

  async function addInstapayTransaction() {
    if (!newInstapay.amount) return
    const { data } = await supabase.from('instapay_transactions')
      .insert({
        shift_id: shift.id,
        employee_id: profile.id,
        sender_name: newInstapay.sender_name,
        amount: Number(newInstapay.amount),
        note: newInstapay.note,
        phone: newInstapay.phone,
      }).select().single()
    setInstapayTransactions([data, ...instapayTransactions])
    setNewInstapay({ sender_name: '', amount: '', note: '', phone: '' })
  }

  async function deleteInstapayTransaction(id) {
    if (!window.confirm('هل تريد حذف هذه العملية؟')) return
    await supabase.from('instapay_transactions').delete().eq('id', id)
    setInstapayTransactions(instapayTransactions.filter(t => t.id !== id))
  }

  async function saveEditInstapay() {
    const { data } = await supabase.from('instapay_transactions')
      .update({ sender_name: editingInstapay.sender_name, amount: editingInstapay.amount, note: editingInstapay.note })
      .eq('id', editingInstapay.id).select().single()
    setInstapayTransactions(instapayTransactions.map(t => t.id === data.id ? data : t))
    setEditingInstapay(null)
  }

  // ٤. خروج بدون إغلاق الوردية
  async function handleSignOut() {
  if (shift?.status === 'open') {
    await saveNow()
  }
  await signOut()
}
  
  async function saveNow() {
  if (!shift?.id) return
  await Promise.all([
    ...fawry.map(machine =>
  supabase.from('fawry').upsert(
    { 
      machine_name: machine.machine_name,
      opening: Number(machine.opening) || 0,
      additions: Number(machine.additions) || 0,
      collections: Number(machine.collections) || 0,
      closing: Number(machine.closing) || 0,
      shift_id: shift.id 
    },
    { onConflict: 'shift_id,machine_name' }
  )
),
    supabase.from('drawer').upsert(
      { shift_id: shift.id, opening: Number(drawerOpening) || 0, closing: Number(drawerClosing) || 0 },
      { onConflict: 'shift_id' }
    ),
    ...wallets.map(wallet =>
  supabase.from('wallets').upsert(
    {
      wallet_name: wallet.wallet_name,
      opening: Number(wallet.opening) || 0,
      closing: Number(wallet.closing) || 0,
      shift_id: shift.id
    },
    { onConflict: 'shift_id,wallet_name' }
  )
),
    supabase.from('instagram').upsert(
  {
    opening: Number(instagram.opening) || 0,
    closing: Number(instagram.closing) || 0,
    shift_id: shift.id
  },
  { onConflict: 'shift_id' }
),
    ...sims.map((sim, i) =>
      supabase.from('sim_numbers').upsert(
        { shift_id: shift.id, slot_number: i + 1, sim_number: sim },
        { onConflict: 'shift_id,slot_number' }
      )
    ),
  ])
  setLastSaved(new Date())
  setTimeout(() => setLastSaved(null), 2000)
}

  async function closeShift() {
    if (!window.confirm('هل أنت متأكد من إغلاق الوردية؟')) return
    await supabase.from('shifts').update({ status: 'closed', end_time: new Date().toISOString() }).eq('id', shift.id)
    await signOut()
  }

  // ١. تحويل أرقام عربية لإنجليزية في getNetworkInfo
  function normalizePhone(phone) {
    return phone?.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660) || ''
  }

  function getNetworkInfo(phone) {
    const clean = normalizePhone(phone).replace(/\s/g, '')
    if (!clean) return null
    const prefix = clean.substring(0, 3)
    if (prefix === '010') return { name: 'Vodafone Cash', color: '#e53935', code: '*9*7*', logo: vodafoneLogo }
    if (prefix === '011') return { name: 'Etisalat Cash', color: '#ff6f00', code: '*777*1*1*', logo: etisalatLogo }
    if (prefix === '012') return { name: 'Orange Cash', color: '#e65100', code: '*9*7*', logo: orangeLogo }
    if (prefix === '015') return { name: 'WE Cash', color: '#6a1b9a', code: '*9*7*', logo: weLogo }
    return null
  }

  async function loadTransfers(walletIndex) {
    const { data } = await supabase
      .from('transfers').select('*')
      .eq('shift_id', shift.id)
      .eq('wallet_index', walletIndex)
      .order('created_at', { ascending: false })
    setTransfers(data || [])
  }

  function handleTransfer(walletIndex) {
    const sim = sims[walletIndex]
    if (!sim) { alert('مفيش رقم شريحة — روح قسم الشرائح وسجل الرقم أول'); return }
    setTransferWallet(walletIndex)
    setTransferPhone('')
    setTransferAmount('')
    loadTransfers(walletIndex)
  }

  async function doTransfer() {
    if (!transferAmount) { alert('اكتب المبلغ أول'); return }
    if (!transferPhone) { alert('اكتب رقم المستلم'); return }
    const sim = sims[transferWallet]
    const network = getNetworkInfo(sim)
    if (!network) { alert('رقم الشريحة مش معروف'); return }

    const { data: saved } = await supabase.from('transfers').insert({
      shift_id: shift.id,
      employee_id: profile.id,
      wallet_index: transferWallet,
      from_number: sim,
      to_number: transferPhone,
      amount: Number(transferAmount),
      network: network.name,
    }).select().single()

    setTransfers([saved, ...transfers])
    setTransferPhone('')
    setTransferAmount('')

    const ussd = `${network.code}${transferPhone}*${transferAmount}#`
    window.location.href = `tel:${encodeURIComponent(ussd)}`
  }

  // ٤. حساب وقت التسليم المتوقع (+٨ ساعات)
  function getExpectedEndTime(startTime) {
    if (!startTime) return null
    const start = new Date(startTime)
    const end = new Date(start.getTime() + 8 * 60 * 60 * 1000)
    return end
  }

  if (loading) return <div style={styles.center}>جاري التحميل...</div>

  if (!shift) return (
    <div style={styles.container}>
      <div style={styles.header}>
        <button onClick={handleSignOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <p style={styles.headerName}>{profile?.name}</p>
          <p style={styles.headerBranch}>{profile?.branches?.name}</p>
        </div>
      </div>
      <div style={styles.startContainer}>
        <p style={styles.startDate}>{currentTime.toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
        <p style={styles.startTime}>{currentTime.toLocaleTimeString('ar-EG')}</p>
        <button style={styles.startBtn} onClick={startShift}>بدء الوردية</button>
      </div>
    </div>
  )

  // ٢. شاشة التحويل — هيدر بلون الشركة، باقي الصفحة أزرق
  if (transferWallet !== null) {
    const sim = sims[transferWallet]
    const network = getNetworkInfo(sim)
    const wallet = wallets[transferWallet]

    return (
      <div style={styles.container}>
        {/* هيدر بلون الشركة */}
        <div style={{ ...styles.header, backgroundColor: network?.color || C.blue }}>
          <button onClick={() => { setTransferWallet(null); setTransferAmount(''); setTransferPhone('') }} style={styles.logoutBtn}>رجوع</button>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '18px' }}>تحويل أموال</p>
        </div>

        <div style={styles.transferContainer}>

          {/* لوجو الشركة بلونها */}
          <div style={{ ...styles.networkBadge, backgroundColor: network?.color || C.blue }}>
            {network?.logo && (
              <img src={network.logo} alt={network.name}
                style={{ width: '80px', height: '80px', objectFit: 'contain', marginBottom: '8px' }} />
            )}
            <p style={{ color: '#fff', fontSize: '13px', opacity: 0.8, margin: 0 }}>بيتبعت من</p>
            <p style={styles.networkName}>{network?.name || 'فوداكاش'}</p>
            <p style={styles.simNumber}>{sim}</p>
          </div>

          {/* بداية ونهاية المحفظة — أزرق */}
          <div style={{ ...styles.card, border: `2px solid ${C.blue}` }}>
            <p style={{ fontWeight: 'bold', fontSize: '16px', color: C.blue, marginBottom: '12px' }}>
              {wallet?.wallet_name}
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-around' }}>
              <div style={{ textAlign: 'center' }}>
                <p style={{ fontSize: '13px', color: '#888', marginBottom: '4px' }}>البداية</p>
                <p style={{ fontSize: '24px', fontWeight: 'bold', color: C.blue }}>{wallet?.opening || 0}</p>
              </div>
              <div style={{ width: '1px', backgroundColor: '#ddd' }} />
              <div style={{ textAlign: 'center' }}>
                <p style={{ fontSize: '13px', color: '#888', marginBottom: '4px' }}>النهاية</p>
                <p style={{ fontSize: '24px', fontWeight: 'bold', color: C.blue }}>{wallet?.closing || 0}</p>
              </div>
              <div style={{ width: '1px', backgroundColor: '#ddd' }} />
              <div style={{ textAlign: 'center' }}>
                <p style={{ fontSize: '13px', color: '#888', marginBottom: '4px' }}>الفرق</p>
                <p style={{ fontSize: '24px', fontWeight: 'bold', color: '#2e7d32' }}>
                  {(Number(wallet?.closing) || 0) - (Number(wallet?.opening) || 0)}
                </p>
              </div>
            </div>
          </div>

          {/* خانتي الرقم والمبلغ */}
          <div style={{ display: 'flex', gap: '10px' }}>
            <div style={{ flex: 1 }}>
              <label style={styles.transferLabel}>المبلغ</label>
              <input style={styles.transferInput} type="number" placeholder="0"
                value={transferAmount} onChange={e => setTransferAmount(e.target.value)} />
            </div>
            <div style={{ flex: 2 }}>
              <label style={styles.transferLabel}>رقم المستلم</label>
              <input style={styles.transferInput} type="tel" placeholder="01xxxxxxxxx"
                value={transferPhone} onChange={e => setTransferPhone(e.target.value)} />
            </div>
          </div>

          {/* كود التحويل — أزرق */}
          {transferAmount && transferPhone && (
            <div style={{ ...styles.ussdBox, border: `2px dashed ${C.blue}` }}>
              <p style={styles.ussdLabel}>كود التحويل</p>
              <p style={{ ...styles.ussdCode, color: C.blue }}>{network?.code}{transferPhone}*{transferAmount}#</p>
            </div>
          )}

          {/* زرار التحويل — أزرق */}
          <button style={{ ...styles.transferBtn, backgroundColor: C.blue }} onClick={doTransfer}>
            📞 تحويل
          </button>
          <p style={styles.transferHint}>هيفتح الاتصال تلقائي بالكود</p>

          {/* العمليات السابقة */}
          {transfers.length > 0 && (
            <div>
              <h3 style={styles.transferHistoryTitle}>العمليات السابقة</h3>
              {transfers.map(t => (
                <div key={t.id} style={{ ...styles.transferHistoryCard, borderRight: `4px solid ${C.blue}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <p style={styles.transferHistoryRow}>إلى: <span style={styles.transferHistoryVal}>{t.to_number}</span></p>
                      <p style={styles.transferHistoryRow}>المبلغ: <span style={{ ...styles.transferHistoryVal, color: C.blue }}>{t.amount} جنيه</span></p>
                      <p style={styles.transferHistoryRow}>من: <span style={styles.transferHistoryVal}>{t.from_number}</span></p>
                      <p style={styles.transferHistoryRow}>الوقت: <span style={styles.transferHistoryVal}>
                        {new Date(t.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                      </span></p>
                    </div>
                    <button onClick={async () => {
                      if (!window.confirm('حذف العملية؟')) return
                      await supabase.from('transfers').delete().eq('id', t.id)
                      setTransfers(transfers.filter(x => x.id !== t.id))
                    }} style={styles.deleteTransferBtn}>🗑</button>
                  </div>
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

  // ٤. حساب وقت التسليم
  const expectedEnd = getExpectedEndTime(shift?.start_time)

  return (
    <div style={styles.container}>

      {/* الهيدر */}
      <div style={styles.header}>
        <button onClick={handleSignOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <p style={styles.headerName}>{profile?.name}</p>
          <p style={styles.headerBranch}>{profile?.branches?.name}</p>
        </div>
      </div>

      {/* ٤. معلومات الوردية */}
      <div style={styles.shiftInfoBar}>
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>بدأ الوردية</p>
          <p style={styles.shiftInfoValue}>
            {shift?.start_time ? new Date(shift.start_time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '--'}
          </p>
        </div>
        <div style={{ width: '1px', backgroundColor: 'rgba(255,255,255,0.3)' }} />
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>موعد التسليم</p>
          <p style={{ ...styles.shiftInfoValue, color: '#ffd54f' }}>
            {expectedEnd ? expectedEnd.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '--'}
          </p>
        </div>
        <div style={{ width: '1px', backgroundColor: 'rgba(255,255,255,0.3)' }} />
        <div style={styles.shiftInfoItem}>
          <p style={styles.shiftInfoLabel}>الحالة</p>
          <p style={{ ...styles.shiftInfoValue, color: '#a5d6a7' }}>
            {shift?.status === 'open' ? '🟢 مفتوحة' : '🔴 مغلقة'}
          </p>
        </div>
      </div>

      {lastSaved && (
        <div style={styles.savedBanner}>✅ تم الحفظ تلقائياً</div>
      )}

      {/* التبويبات */}
      <div style={styles.tabs}>
        {sections.map(s => (
          <button key={s.key} onClick={() => setActiveSection(s.key)}
            style={{ ...styles.tab, ...(activeSection === s.key ? styles.activeTab : {}) }}>
            {s.label}
          </button>
        ))}
      </div>

      <div style={styles.content}>

        {/* الفوري */}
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
                      <input style={styles.input} type="number" value={machine[field]}
                        onChange={e => updateFawry(i, field, e.target.value)} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* الدرج */}
        {activeSection === 'drawer' && (
          <div>
            <h3 style={styles.sectionTitle}>الدرج</h3>
            <div style={styles.card}>
              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>البداية</label>
                  <input style={styles.input} type="number" value={drawerOpening} onChange={e => setDrawerOpening(e.target.value)} />
                </div>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>النهاية</label>
                  <input style={styles.input} type="number" value={drawerClosing} onChange={e => setDrawerClosing(e.target.value)} />
                </div>
              </div>
            </div>

            <h3 style={styles.sectionTitle}>حركات الدرج</h3>
            <div style={styles.card}>
              <div style={styles.row}>
                <select style={{ ...styles.input, flex: 1 }} value={newMovement.type}
                  onChange={e => setNewMovement({ ...newMovement, type: e.target.value })}>
                  <option value="in">داخل الدرج</option>
                  <option value="out">خارج الدرج</option>
                </select>
                <input style={{ ...styles.input, flex: 1 }} type="number" placeholder="المبلغ"
                  value={newMovement.amount} onChange={e => setNewMovement({ ...newMovement, amount: e.target.value })} />
              </div>
              <input style={{ ...styles.input, marginTop: '10px' }} placeholder="الوصف"
                value={newMovement.description} onChange={e => setNewMovement({ ...newMovement, description: e.target.value })} />
              <button style={styles.addBtn} onClick={addMovement}>إضافة</button>
            </div>

            {movements.map(m => (
              <div key={m.id}>
                {editingMovement?.id === m.id ? (
                  <div style={styles.card}>
                    <div style={styles.row}>
                      <select style={{ ...styles.input, flex: 1 }} value={editingMovement.type}
                        onChange={e => setEditingMovement({ ...editingMovement, type: e.target.value })}>
                        <option value="in">داخل الدرج</option>
                        <option value="out">خارج الدرج</option>
                      </select>
                      <input style={{ ...styles.input, flex: 1 }} type="number" value={editingMovement.amount}
                        onChange={e => setEditingMovement({ ...editingMovement, amount: e.target.value })} />
                    </div>
                    <input style={{ ...styles.input, marginTop: '10px' }} value={editingMovement.description}
                      onChange={e => setEditingMovement({ ...editingMovement, description: e.target.value })} />
                    <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                      <button style={styles.saveEditBtn} onClick={saveEditMovement}>حفظ</button>
                      <button style={styles.cancelBtn} onClick={() => setEditingMovement(null)}>إلغاء</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ ...styles.card, borderRight: `4px solid ${m.type === 'in' ? C.blue : C.red}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <p style={{ fontWeight: 'bold', color: m.type === 'in' ? C.blue : C.red, fontSize: '16px' }}>
                        {m.type === 'in' ? '⬇️ داخل' : '⬆️ خارج'} — {m.amount} جنيه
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

        {/* المحافظ */}
        {activeSection === 'wallets' && (
          <div>
            <h3 style={styles.sectionTitle}>المحافظ</h3>
            {wallets.map((wallet, i) => {
              const sim = sims[i]
              const network = getNetworkInfo(sim)
              return (
                <div key={i} style={{ ...styles.card, borderTop: `4px solid ${network?.color || C.blue}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <p style={styles.machineName}>{wallet.wallet_name}</p>
                    {sim ? (
                      <div style={{ backgroundColor: network?.color || C.blue, padding: '6px 14px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {network?.logo && <img src={network.logo} alt="" style={{ width: '22px', height: '22px', objectFit: 'contain' }} />}
                        <span style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold' }}>{sim}</span>
                      </div>
                    ) : (
                      <span style={{ fontSize: '13px', color: '#aaa' }}>مفيش رقم</span>
                    )}
                  </div>
                  <div style={styles.row}>
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>البداية</label>
                      <input style={styles.input} type="number" value={wallet.opening}
                        onChange={e => updateWallet(i, 'opening', e.target.value)} />
                    </div>
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>النهاية</label>
                      <input style={styles.input} type="number" value={wallet.closing}
                        onChange={e => updateWallet(i, 'closing', e.target.value)} />
                    </div>
                  </div>
                  <button
                    style={{ ...styles.walletTransferBtn, backgroundColor: network?.color || C.blue }}
                    onClick={() => handleTransfer(i)}>
                    📞 تحويل {network ? `(${network.name})` : ''}
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Instapay */}
        {activeSection === 'instagram' && (
          <div>
            <h3 style={styles.sectionTitle}>Instapay</h3>
            <div style={styles.card}>
              <p style={{ fontWeight: 'bold', fontSize: '16px', color: C.blue, marginBottom: '12px' }}>الرصيد</p>
              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>البداية</label>
                  <input style={styles.input} type="number" value={instagram.opening}
                    onChange={e => setInstagram({ ...instagram, opening: e.target.value })} />
                </div>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>النهاية</label>
                  <input style={styles.input} type="number" value={instagram.closing}
                    onChange={e => setInstagram({ ...instagram, closing: e.target.value })} />
                </div>
              </div>
            </div>

            <h3 style={{ ...styles.sectionTitle, marginTop: '8px' }}>تسجيل عملية استقبال</h3>
            <div style={styles.card}>
              <div style={styles.row}>
                <div style={styles.fieldGroup}>
                  <label style={styles.label}>المبلغ</label>
                  <input style={styles.input} type="number" placeholder="0"
                    value={newInstapay.amount}
                    onChange={e => setNewInstapay({ ...newInstapay, amount: e.target.value })} />
                </div>
                <div style={{ flex: 2 }}>
                  <label style={styles.label}>اسم المرسل</label>
                  <input style={styles.input} type="text" placeholder="اسم العميل"
                    value={newInstapay.sender_name}
                    onChange={e => setNewInstapay({ ...newInstapay, sender_name: e.target.value })} />
                </div>
              </div>
              <input style={{ ...styles.input, marginTop: '10px' }} type="tel" placeholder="رقم العميل"
                value={newInstapay.phone}
                onChange={e => setNewInstapay({ ...newInstapay, phone: e.target.value })} />
              <input style={{ ...styles.input, marginTop: '10px' }} placeholder="ملاحظة (اختياري)"
                value={newInstapay.note}
                onChange={e => setNewInstapay({ ...newInstapay, note: e.target.value })} />
              <button style={styles.addBtn} onClick={addInstapayTransaction}>إضافة عملية</button>
            </div>

            {instapayTransactions.length > 0 && (
              <div style={{ ...styles.card, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <p style={{ color: '#666', fontSize: '15px' }}>إجمالي الاستقبال</p>
                  <p style={{ fontSize: '26px', fontWeight: 'bold', color: C.blue }}>
                    {instapayTransactions.reduce((sum, t) => sum + Number(t.amount), 0).toLocaleString('ar-EG')} جنيه
                  </p>
                </div>
              </div>
            )}

            {instapayTransactions.map(t => (
              <div key={t.id}>
                {editingInstapay?.id === t.id ? (
                  <div style={styles.card}>
                    <div style={styles.row}>
                      <div style={styles.fieldGroup}>
                        <label style={styles.label}>المبلغ</label>
                        <input style={styles.input} type="number" value={editingInstapay.amount}
                          onChange={e => setEditingInstapay({ ...editingInstapay, amount: e.target.value })} />
                      </div>
                      <div style={{ flex: 2 }}>
                        <label style={styles.label}>اسم المرسل</label>
                        <input style={styles.input} value={editingInstapay.sender_name}
                          onChange={e => setEditingInstapay({ ...editingInstapay, sender_name: e.target.value })} />
                      </div>
                    </div>
                    <input style={{ ...styles.input, marginTop: '10px' }} value={editingInstapay.note || ''}
                      onChange={e => setEditingInstapay({ ...editingInstapay, note: e.target.value })} />
                    <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                      <button style={styles.saveEditBtn} onClick={saveEditInstapay}>حفظ</button>
                      <button style={styles.cancelBtn} onClick={() => setEditingInstapay(null)}>إلغاء</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ ...styles.card, borderRight: `4px solid ${C.blue}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <p style={{ fontWeight: 'bold', color: C.blue, fontSize: '18px' }}>
                        {Number(t.amount).toLocaleString('ar-EG')} جنيه
                      </p>
                      {t.sender_name && <p style={{ color: '#555', fontSize: '15px' }}>من: {t.sender_name}</p>}
                      {t.phone && <p style={{ color: '#555', fontSize: '15px' }}>رقم: {t.phone}</p>}
                      {t.note && <p style={{ color: '#888', fontSize: '14px' }}>{t.note}</p>}
                      <p style={{ color: '#aaa', fontSize: '13px' }}>
                        {new Date(t.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                      </p>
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

        {/* الشرائح */}
        {activeSection === 'sims' && (
          <div>
            <h3 style={styles.sectionTitle}>أرقام الشرائح</h3>
            <p style={{ fontSize: '14px', color: '#888', marginBottom: '12px' }}>
              كل رقم مرتبط بالمحفظة المقابلة تلقائي
            </p>
            {sims.map((sim, i) => {
              const network = getNetworkInfo(sim)
              const isEditing = editingSim === i
              return (
                <div key={i} style={{ ...styles.card, borderRight: `4px solid ${network?.color || C.blue}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <label style={{ fontSize: '15px', fontWeight: 'bold', color: C.blue }}>
                      شريحة {i + 1} — محفظة {i + 1}
                    </label>
                    {network && (
                      <div style={{ backgroundColor: network.color, padding: '5px 14px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <img src={network.logo} alt={network.name} style={{ width: '22px', height: '22px', objectFit: 'contain' }} />
                        <span style={{ color: '#fff', fontSize: '13px', fontWeight: 'bold' }}>{network.name}</span>
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <div>
                      <input
                        style={styles.input}
                        type="text"
                        inputMode="numeric"
                        placeholder="مثال: 01012345678"
                        value={editingSimValue}
                  onChange={e => {
                    const val = e.target.value
                    const normalized = val.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
                        setEditingSimValue(normalized)
                         // حفظ تلقائي بعد ثانية من الكتابة
                        if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
                        autoSaveTimer.current = setTimeout(async () => {
                        if (normalized.length >= 11) {
                           await supabase.from('sim_numbers').upsert(
                            { shift_id: shift.id, slot_number: i + 1, sim_number: normalized },
                            { onConflict: 'shift_id,slot_number' }
                              )
                             const u = [...sims]; u[i] = normalized; setSims(u)
    }
  }, 1000)
}}                        autoFocus
                      />
                      {getNetworkInfo(editingSimValue) && (
                        <div style={{
                          marginTop: '10px', padding: '14px', borderRadius: '10px',
                          backgroundColor: getNetworkInfo(editingSimValue).color,
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px'
                        }}>
                          <img src={getNetworkInfo(editingSimValue).logo} alt=""
                            style={{ width: '40px', height: '40px', objectFit: 'contain' }} />
                          <span style={{ color: '#fff', fontWeight: 'bold', fontSize: '18px' }}>
                            {getNetworkInfo(editingSimValue).name}
                          </span>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '10px', marginTop: '12px' }}>
                        <button style={styles.saveEditBtn} onClick={async () => {
                          await saveSim(i, editingSimValue)
                          setEditingSim(null)
                        }}>حفظ</button>
                        <button style={styles.cancelBtn} onClick={() => setEditingSim(null)}>إلغاء</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <p style={{ fontSize: '20px', fontWeight: 'bold', color: sim ? '#333' : '#aaa' }}>
                        {sim || 'اضغط إضافة'}
                      </p>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button style={styles.editBtn} onClick={() => { setEditingSim(i); setEditingSimValue(sim) }}>
                          {sim ? 'تعديل' : 'إضافة'}
                        </button>
                        {sim && (
                          <button style={styles.deleteBtn} onClick={() => deleteSim(i)}>حذف</button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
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
  blue: '#1a1aee',
  red: '#e53935',
  white: '#ffffff',
  bg: '#f0f2ff',
}

const styles = {
  container: { maxWidth: '500px', margin: '0 auto', paddingBottom: '100px', direction: 'rtl', backgroundColor: C.bg, minHeight: '100vh' },
  center: { textAlign: 'center', marginTop: '50px', fontSize: '22px' },
  header: { backgroundColor: C.blue, color: C.white, padding: '18px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  headerName: { fontWeight: 'bold', fontSize: '18px', margin: 0 },
  headerBranch: { fontSize: '14px', opacity: 0.8, margin: 0 },
  logoutBtn: { backgroundColor: 'transparent', border: `1px solid ${C.white}`, color: C.white, padding: '8px 16px', borderRadius: '20px', cursor: 'pointer', fontSize: '14px' },
  // ٤. شريط معلومات الوردية
  shiftInfoBar: { backgroundColor: '#1212cc', padding: '12px 16px', display: 'flex', justifyContent: 'space-around', alignItems: 'center' },
  shiftInfoItem: { textAlign: 'center' },
  shiftInfoLabel: { color: 'rgba(255,255,255,0.7)', fontSize: '12px', margin: 0, marginBottom: '2px' },
  shiftInfoValue: { color: C.white, fontSize: '16px', fontWeight: 'bold', margin: 0 },
  savedBanner: { backgroundColor: '#e8f5e9', textAlign: 'center', padding: '8px', fontSize: '14px', color: '#2e7d32', fontWeight: 'bold' },
  statusBadge: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', fontSize: '14px', fontWeight: 'bold' },
  savedText: { fontSize: '12px', color: C.blue },
  tabs: { display: 'flex', overflowX: 'auto', backgroundColor: C.white, borderBottom: `3px solid ${C.blue}` },
  tab: { padding: '16px 18px', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '15px', whiteSpace: 'nowrap', color: '#666', fontWeight: 'bold' },
  activeTab: { color: C.white, backgroundColor: C.blue },
  content: { padding: '16px' },
  sectionTitle: { fontSize: '20px', fontWeight: 'bold', marginBottom: '14px', color: C.blue },
  card: { backgroundColor: C.white, borderRadius: '14px', padding: '18px', marginBottom: '14px', boxShadow: '0 2px 8px rgba(26,26,238,0.08)' },
  machineName: { fontWeight: 'bold', fontSize: '18px', margin: 0, color: C.blue },
  row: { display: 'flex', gap: '10px', flexWrap: 'wrap' },
  fieldGroup: { flex: 1, minWidth: '80px' },
  label: { display: 'block', fontSize: '13px', color: '#888', marginBottom: '6px' },
  input: { width: '100%', padding: '14px', fontSize: '17px', borderRadius: '10px', border: `2px solid #e0e0ff`, textAlign: 'right', outline: 'none', boxSizing: 'border-box' },
  addBtn: { marginTop: '14px', width: '100%', padding: '16px', backgroundColor: C.blue, color: C.white, border: 'none', borderRadius: '10px', fontSize: '18px', cursor: 'pointer', fontWeight: 'bold' },
  editBtn: { padding: '8px 14px', backgroundColor: C.blue, color: C.white, border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' },
  deleteBtn: { padding: '8px 14px', backgroundColor: C.red, color: C.white, border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' },
  saveEditBtn: { flex: 1, padding: '12px', backgroundColor: C.blue, color: C.white, border: 'none', borderRadius: '10px', cursor: 'pointer', fontSize: '16px' },
  cancelBtn: { flex: 1, padding: '12px', backgroundColor: '#888', color: C.white, border: 'none', borderRadius: '10px', cursor: 'pointer', fontSize: '16px' },
  footer: { position: 'fixed', bottom: 0, left: 0, right: 0, backgroundColor: C.white, padding: '14px 16px', display: 'flex', gap: '12px', boxShadow: '0 -2px 8px rgba(0,0,0,0.1)' },
  saveBtn: { flex: 1, padding: '16px', backgroundColor: C.blue, color: C.white, border: 'none', borderRadius: '10px', fontSize: '17px', cursor: 'pointer', fontWeight: 'bold' },
  closeBtn: { flex: 1, padding: '16px', backgroundColor: C.red, color: C.white, border: 'none', borderRadius: '10px', fontSize: '17px', cursor: 'pointer', fontWeight: 'bold' },
  startContainer: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '70vh', gap: '24px' },
  startDate: { fontSize: '20px', color: C.blue, fontWeight: 'bold' },
  startTime: { fontSize: '48px', color: C.blue, fontWeight: 'bold' },
  startBtn: { padding: '22px 70px', backgroundColor: C.blue, color: C.white, border: 'none', borderRadius: '18px', fontSize: '26px', cursor: 'pointer', fontWeight: 'bold', boxShadow: '0 4px 15px rgba(26,26,238,0.3)' },
  walletTransferBtn: { marginTop: '14px', width: '100%', padding: '16px', color: C.white, border: 'none', borderRadius: '10px', fontSize: '17px', cursor: 'pointer', fontWeight: 'bold' },
  transferContainer: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' },
  networkBadge: { borderRadius: '16px', padding: '24px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' },
  networkName: { color: C.white, fontSize: '24px', fontWeight: 'bold', margin: '8px 0' },
  simNumber: { color: C.white, fontSize: '18px', opacity: 0.9, margin: 0 },
  transferLabel: { display: 'block', fontSize: '14px', color: '#888', marginBottom: '8px' },
  transferInput: { width: '100%', padding: '16px', fontSize: '20px', borderRadius: '12px', border: `2px solid #e0e0ff`, textAlign: 'center', outline: 'none', boxSizing: 'border-box' },
  ussdBox: { backgroundColor: C.white, borderRadius: '12px', padding: '16px', textAlign: 'center' },
  ussdLabel: { fontSize: '13px', color: '#888', marginBottom: '8px' },
  ussdCode: { fontSize: '24px', fontWeight: 'bold', letterSpacing: '2px' },
  transferBtn: { padding: '20px', border: 'none', borderRadius: '14px', fontSize: '22px', cursor: 'pointer', fontWeight: 'bold', width: '100%' },
  transferHint: { textAlign: 'center', color: '#888', fontSize: '14px', marginTop: '-6px' },
  transferHistoryTitle: { fontSize: '17px', fontWeight: 'bold', color: C.blue, marginBottom: '12px' },
  transferHistoryCard: { backgroundColor: C.white, borderRadius: '12px', padding: '16px', marginBottom: '12px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' },
  transferHistoryRow: { fontSize: '15px', color: '#555', marginBottom: '6px' },
  transferHistoryVal: { fontWeight: 'bold', color: '#1b1b1b' },
  deleteTransferBtn: { backgroundColor: 'transparent', border: 'none', cursor: 'pointer', fontSize: '22px' },
}