import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../context/AuthContext'
import { useBackHandler } from '../navigation/backStack'
import StatusLabel from '../components/StatusLabel'
import { ArrowUpIcon, ArrowDownIcon } from '../components/Icons'

const C = {
  blue: 'var(--primary)',
  red: 'var(--danger)',
  green: 'var(--success)',
  white: '#ffffff',
  bg: 'var(--slate-50)',
}

export default function BranchManagerDashboard() {
  const { profile, signOut } = useAuth()
  const [shifts, setShifts] = useState([])
  const [selectedShift, setSelectedShift] = useState(null)
  const [shiftDetails, setShiftDetails] = useState(null)
  const [profit, setProfit] = useState(null)
  const [loading, setLoading] = useState(true)
  const [detailsTab, setDetailsTab] = useState('fawry')

  // Phone Back / the floating back button closes the shift-details screen.
  useBackHandler(!!shiftDetails, () => { setShiftDetails(null); setProfit(null) })

  useEffect(() => {
    fetchBranchShifts()
  }, [])

  async function fetchBranchShifts() {
    setLoading(true)
    const { data } = await supabase
      .from('shifts')
      .select('*, users(name)')
      .eq('branch_id', profile.branch_id)
      .order('date', { ascending: false })
      .limit(30)
    setShifts(data || [])
    setLoading(false)
  }

  async function loadShiftDetails(shift) {
    setSelectedShift(shift.id)
    setDetailsTab('fawry')

    const [fawryData, drawerData, walletsData, movementsData, instaData, transfersData, instapayData, summaryData] = await Promise.all([
      supabase.from('fawry').select('*').eq('shift_id', shift.id),
      supabase.from('drawer').select('*').eq('shift_id', shift.id).maybeSingle(),
      supabase.from('wallets').select('*').eq('shift_id', shift.id),
      supabase.from('drawer_movements').select('*').eq('shift_id', shift.id),
      supabase.from('instagram').select('*').eq('shift_id', shift.id).maybeSingle(),
      supabase.from('transfers').select('*').eq('shift_id', shift.id).order('created_at', { ascending: false }),
      supabase.from('instapay_transactions').select('*').eq('shift_id', shift.id).order('created_at', { ascending: false }),
      supabase.from('shift_profit_summary').select('net_profit').eq('shift_id', shift.id).maybeSingle(),
    ])

    let totalIn = 0, totalOut = 0
    fawryData.data?.forEach(m => {
      totalIn += Number(m.opening || 0) + Number(m.additions || 0)
      totalOut += Number(m.closing || 0) + Number(m.collections || 0)
    })
    totalIn += Number(drawerData.data?.opening || 0)
    totalOut += Number(drawerData.data?.closing || 0)
    walletsData.data?.forEach(w => {
      totalIn += Number(w.opening || 0)
      totalOut += Number(w.closing || 0)
    })
    totalIn += Number(instaData.data?.opening || 0)
    totalOut += Number(instaData.data?.closing || 0)
    movementsData.data?.forEach(m => {
      if (m.type === 'in') totalIn += Number(m.amount || 0)
      if (m.type === 'out') totalOut += Number(m.amount || 0)
    })

    setProfit(summaryData.data?.net_profit != null ? Number(summaryData.data.net_profit) : (totalOut - totalIn))
    setShiftDetails({
      shift,
      fawry: (fawryData.data || []).sort((a, b) => {
        const order = ['فوري رئيسي', 'فوري هواء', 'كاش اوت', 'ممكن 1', 'ممكن 2']
        return order.indexOf(a.machine_name) - order.indexOf(b.machine_name)
      }),
      drawer: drawerData.data,
      wallets: walletsData.data || [],
      movements: movementsData.data || [],
      instagram: instaData.data,
      transfers: transfersData.data || [],
      instapay: instapayData.data || [],
    })
  }

  if (loading) return <div style={{ textAlign: 'center', marginTop: '50px', fontSize: '20px' }}>جاري التحميل...</div>

  if (shiftDetails) {
    const { shift, fawry, drawer, wallets, movements, instagram, transfers, instapay } = shiftDetails
    const detailTabs = [
      { key: 'fawry', label: 'الفوري' },
      { key: 'drawer', label: 'الدرج' },
      { key: 'wallets', label: 'المحافظ' },
      { key: 'transfers', label: 'التحويلات' },
      { key: 'instapay', label: 'Instapay' },
      { key: 'profit', label: 'الربح' },
    ]

    return (
      <div style={styles.container}>
        <div style={styles.header}>
          <button onClick={() => { setShiftDetails(null); setProfit(null) }} style={styles.logoutBtn}>رجوع</button>
          <div style={{ textAlign: 'right' }}>
            <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '16px', margin: 0 }}>{shift.users?.name}</p>
            <p style={{ color: '#fff', fontSize: '12px', opacity: 0.8, margin: 0 }}>
              {shift.date} | {shift.start_time ? new Date(shift.start_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''}
              {shift.end_time ? ' ← ' + new Date(shift.end_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ' ← لسه شغال'}
            </p>
          </div>
        </div>

        <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee', margin: '16px 16px 0' }}>
          <p style={styles.profitLabel}>صافي الربح</p>
          <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
            {profit?.toLocaleString('en-US')} جنيه
          </p>
        </div>

        <div className="app-tabs" style={{ ...styles.tabs, marginTop: '16px' }}>
          {detailTabs.map(t => (
            <button key={t.key} onClick={() => setDetailsTab(t.key)}
              style={{ ...styles.tab, ...(detailsTab === t.key ? styles.activeTab : {}) }}>
              {t.label}
            </button>
          ))}
        </div>

        <div key={detailsTab} style={{ padding: '16px', animation: 'fadeInUp 0.35s ease-out' }}>
          {detailsTab === 'fawry' && (
            <div>
              <h3 style={styles.sectionTitle}>الفوري</h3>
              {fawry.map((m, i) => (
                <div key={i} style={styles.detailCard}>
                  <p style={{ fontWeight: 'bold', color: C.blue, marginBottom: '10px' }}>{m.machine_name}</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {[['البداية', m.opening], ['إضافة', m.additions], ['تحصيل', m.collections], ['النهاية', m.closing]].map(([label, val]) => (
                      <div key={label} style={styles.detailItem}>
                        <p style={styles.detailLabel}>{label}</p>
                        <p style={styles.detailValue}>{val}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {detailsTab === 'drawer' && (
            <div>
              <h3 style={styles.sectionTitle}>الدرج</h3>
              <div style={styles.detailCard}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{drawer?.opening || 0}</p></div>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{drawer?.closing || 0}</p></div>
                </div>
              </div>
              <h3 style={{ ...styles.sectionTitle, marginTop: '16px' }}>حركات الدرج</h3>
              {movements.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '20px' }}>مفيش حركات</p>}
              {movements.map((m, i) => (
                <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${m.type === 'in' ? C.green : C.red}` }}>
                  <p style={{ fontWeight: 'bold', color: m.type === 'in' ? C.green : C.red }}>
                    {m.type === 'in' ? <><ArrowDownIcon /> داخل</> : <><ArrowUpIcon /> خارج</>} — {m.amount} جنيه
                  </p>
                  {m.description && <p style={{ color: '#666', fontSize: '13px' }}>{m.description}</p>}
                </div>
              ))}
            </div>
          )}

          {detailsTab === 'wallets' && (
            <div>
              <h3 style={styles.sectionTitle}>المحافظ</h3>
              {wallets.map((w, i) => (
                <div key={i} style={styles.detailCard}>
                  <p style={{ fontWeight: 'bold', color: C.blue, marginBottom: '8px' }}>{w.wallet_name}</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{w.opening}</p></div>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{w.closing}</p></div>
                    <div style={styles.detailItem}>
                      <p style={styles.detailLabel}>الفرق</p>
                      <p style={{ ...styles.detailValue, color: (Number(w.closing) - Number(w.opening)) >= 0 ? C.green : C.red }}>
                        {Number(w.closing) - Number(w.opening)}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {detailsTab === 'transfers' && (
            <div>
              <h3 style={styles.sectionTitle}>التحويلات</h3>
              {transfers.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '20px' }}>مفيش تحويلات</p>}
              {transfers.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <p style={{ color: '#666' }}>إجمالي التحويلات</p>
                    <p style={{ fontWeight: 'bold', color: C.blue, fontSize: '20px' }}>
                      {transfers.reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                </div>
              )}
              {transfers.map((t, i) => (
                <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${C.blue}` }}>
                  <p style={{ fontWeight: 'bold', color: C.blue, fontSize: '16px' }}>{Number(t.amount).toLocaleString('en-US')} جنيه</p>
                  <p style={{ color: '#555', fontSize: '13px' }}>إلى: {t.to_number}</p>
                  <p style={{ color: '#aaa', fontSize: '12px' }}>{new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</p>
                </div>
              ))}
            </div>
          )}

          {detailsTab === 'instapay' && (
            <div>
              <h3 style={styles.sectionTitle}>Instapay</h3>
              {instapay.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '20px' }}>مفيش عمليات</p>}
              {instapay.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <p style={{ color: '#666' }}>إجمالي الاستقبال</p>
                    <p style={{ fontWeight: 'bold', color: C.green, fontSize: '20px' }}>
                      {instapay.filter(t => t.type !== 'out').reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px' }}>
                    <p style={{ color: '#666' }}>إجمالي الإرسال</p>
                    <p style={{ fontWeight: 'bold', color: C.red, fontSize: '20px' }}>
                      {instapay.filter(t => t.type === 'out').reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', borderTop: '1px solid #ccc', paddingTop: '8px' }}>
                    <p style={{ color: '#666', fontWeight: 'bold' }}>الصافي</p>
                    {(() => {
                      const net = instapay.reduce((s, t) => s + (t.type === 'out' ? -Number(t.amount) : Number(t.amount)), 0);
                      return (
                        <p style={{ fontWeight: 'bold', color: net >= 0 ? C.green : C.red, fontSize: '20px' }}>
                          {net.toLocaleString('en-US')} جنيه
                        </p>
                      );
                    })()}
                  </div>
                </div>
              )}
              {instapay.map((t, i) => {
                const isOut = t.type === 'out';
                return (
                  <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${isOut ? C.red : C.green}` }}>
                    <p style={{ fontWeight: 'bold', color: isOut ? C.red : C.green, fontSize: '16px' }}>
                      {isOut ? <><ArrowUpIcon /> إرسال</> : <><ArrowDownIcon /> استقبال</>} — {Number(t.amount).toLocaleString('en-US')} جنيه
                    </p>
                    {t.sender_name && <p style={{ color: '#555', fontSize: '13px' }}>{isOut ? 'إلى:' : 'من:'} {t.sender_name}</p>}
                    {t.phone && <p style={{ color: '#555', fontSize: '13px' }}>رقم: {t.phone}</p>}
                    {t.commission > 0 && <p style={{ color: '#2e7d32', fontWeight: 'bold', fontSize: '13px' }}>عمولة كاش: {t.commission} جنيه</p>}
                  </div>
                );
              })}
            </div>
          )}

          {detailsTab === 'profit' && (
            <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee' }}>
              <p style={styles.profitLabel}>صافي الربح</p>
              <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
                {profit?.toLocaleString('en-US')} جنيه
              </p>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <button onClick={signOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '18px', margin: 0 }}>{profile?.name}</p>
          <p style={{ color: '#fff', fontSize: '13px', opacity: 0.8, margin: 0 }}>مدير فرع — {profile?.branches?.name}</p>
        </div>
      </div>

      <div style={{ padding: '16px' }}>
        <h3 style={styles.sectionTitle}>ورديات فرعك</h3>
        <p style={{ color: '#888', fontSize: '14px', marginBottom: '16px' }}>{profile?.branches?.name}</p>

        {shifts.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '40px' }}>مفيش ورديات النهارده</p>}

        {shifts.map(s => (
          <div key={s.id} style={{ ...styles.shiftCard, ...(selectedShift === s.id ? { borderRight: `4px solid ${C.blue}` } : {}) }}>
            <div onClick={() => loadShiftDetails(s)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 'bold', fontSize: '16px' }}>{s.users?.name}</span>
                <span style={{ fontSize: '13px', fontWeight: 'bold', color: s.status === 'open' ? C.green : C.red }}>
                  <StatusLabel open={s.status === 'open'} />
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '6px' }}>
                <p style={{ color: '#888', fontSize: '13px' }}>{s.date}</p>
                <p style={{ color: '#888', fontSize: '13px' }}>
                  {s.start_time ? new Date(s.start_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''}
                  {s.end_time ? ' ← ' + new Date(s.end_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''}
                </p>
              </div>
              <p style={{ fontSize: '12px', color: '#aaa', marginTop: '2px' }}>وردية رقم {s.shift_number || 1}</p>
            </div>

            {s.status === 'open' && (
              <button
                style={{ marginTop: '10px', width: '100%', padding: '8px', backgroundColor: C.red, color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}
                onClick={async (e) => {
                  e.stopPropagation()
                  if (!window.confirm(`إغلاق وردية ${s.users?.name}؟`)) return
                  const { error } = await supabase.from('shifts').update({ status: 'closed', end_time: new Date().toISOString() }).eq('id', s.id)
                  if (error) {
                    alert('تعذر إغلاق الوردية: ' + error.message)
                    return
                  }
                  fetchBranchShifts()
                }}>
                إغلاق الوردية
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

const styles = {
  container: {
    maxWidth: '500px',
    margin: '0 auto',
    direction: 'rtl',
    paddingBottom: '40px',
    backgroundColor: 'var(--slate-50)',
    minHeight: '100dvh',
    boxShadow: '0 0 30px rgba(0, 0, 0, 0.05)',
  },
  header: {
    background: 'linear-gradient(135deg, var(--slate-900) 0%, #1e1b4b 100%)',
    color: C.white,
    padding: '18px 16px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    boxShadow: 'var(--shadow-md)',
  },
  logoutBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    border: '1px solid rgba(255, 255, 255, 0.2)',
    color: '#fff',
    padding: '8px 16px',
    borderRadius: '20px',
    cursor: 'pointer',
    minHeight: '44px',
    fontSize: '14px',
    fontWeight: '600',
    transition: 'var(--transition)',
  },
  tabs: {
    display: 'flex',
    overflowX: 'auto',
    backgroundColor: '#fff',
    borderBottom: '1px solid var(--slate-200)',
    padding: '6px',
    gap: '6px',
  },
  tab: {
    flex: 1,
    padding: '12px 16px',
    minHeight: '44px',
    border: 'none',
    backgroundColor: 'transparent',
    cursor: 'pointer',
    fontSize: '14px',
    whiteSpace: 'nowrap',
    color: 'var(--slate-500)',
    fontWeight: '700',
    borderRadius: 'var(--radius-md)',
    transition: 'var(--transition)',
  },
  activeTab: {
    color: '#fff',
    backgroundColor: 'var(--primary)',
    boxShadow: '0 4px 12px rgba(79, 70, 229, 0.15)',
  },
  sectionTitle: { fontSize: '18px', fontWeight: '800', marginBottom: '16px', color: 'var(--slate-900)', lineHeight: 1.4, paddingInlineStart: '12px', borderInlineStart: '4px solid var(--primary)' },
  shiftCard: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    marginBottom: '12px',
    cursor: 'pointer',
    boxShadow: 'var(--shadow-sm)',
    transition: 'var(--transition)',
    border: '1px solid var(--slate-200)',
  },
  detailCard: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    marginBottom: '12px',
    boxShadow: 'var(--shadow-sm)',
    border: '1px solid var(--slate-200)',
  },
  detailItem: {
    flex: 1,
    textAlign: 'center',
    backgroundColor: 'var(--slate-50)',
    borderRadius: 'var(--radius-md)',
    padding: '10px',
    border: '1px solid var(--slate-200)',
  },
  detailLabel: { fontSize: '12px', color: 'var(--slate-500)', marginBottom: '4px', fontWeight: '600' },
  detailValue: { fontSize: '18px', fontWeight: '800', color: 'var(--slate-900)' },
  profitCard: {
    borderRadius: 'var(--radius-lg)',
    padding: '24px',
    textAlign: 'center',
    marginTop: '16px',
    boxShadow: 'var(--shadow-md)',
    border: '1px solid var(--slate-200)',
  },
  profitLabel: { fontSize: '14px', color: 'var(--slate-500)', marginBottom: '6px', fontWeight: '600' },
  profitAmount: { fontSize: '32px', fontWeight: '800' },
}