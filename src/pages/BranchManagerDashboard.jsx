import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../context/AuthContext'
import { useBackHandler } from '../navigation/backStack'
import StatusLabel from '../components/StatusLabel'
import { ArrowUpIcon, ArrowDownIcon, GreetingIcon } from '../components/Icons'
import { getTimeGreeting } from '../utils/greeting'
import { buildShiftsCsv, downloadCsv } from '../utils/exportCsv'
import { roundMoney } from '../smsParser'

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
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [timeGreeting] = useState(() => getTimeGreeting())
  const [report, setReport] = useState(null)

  // Phone Back / the floating back button closes the shift-details screen.
  useBackHandler(!!shiftDetails, () => { setShiftDetails(null); setProfit(null) })

  const fetchReport = useCallback(async (from, to) => {
    const { data, error } = await supabase.rpc('get_branch_report', {
      p_branch_id: profile.branch_id,
      p_date_from: from || null,
      p_date_to: to || null,
    })
    if (!error && data) setReport(data)
  }, [profile.branch_id])

  const fetchBranchShifts = useCallback(async ({ from = '', to = '', status = '', offset = 0, append = false } = {}) => {
    if (append) setLoadingMore(true)
    else setLoading(true)

    const { data, error } = await supabase.rpc('list_branch_shifts', {
      p_branch_id: profile.branch_id,
      p_limit: 30,
      p_offset: offset,
      p_date_from: from || null,
      p_date_to: to || null,
      p_status: status || null,
    })
    if (error) {
      alert('تعذر تحميل الورديات: ' + error.message)
      if (!append) setShifts([])
    } else {
      const rows = data || []
      setHasMore(rows.length === 30)
      setShifts(prev => (append ? [...prev, ...rows] : rows))
    }
    setLoading(false)
    setLoadingMore(false)
  }, [profile.branch_id])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchBranchShifts()
    fetchReport('', '')
  }, [fetchBranchShifts, fetchReport])

  async function loadShiftDetails(shift) {
    setSelectedShift(shift.id)
    setDetailsTab('fawry')

    const { data, error } = await supabase.rpc('get_shift_details', { p_shift_id: shift.id })
    if (error || !data) {
      alert('تعذر تحميل تفاصيل الوردية: ' + (error?.message || 'خطأ غير معروف'))
      return
    }

    setProfit(Number(data.summary?.net_profit ?? 0))
    setShiftDetails({
      shift: data.shift || shift,
      fawry: data.fawry || [],
      drawer: data.drawer || null,
      wallets: data.wallets || [],
      movements: data.movements || [],
      instagram: data.instagram || null,
      transfers: data.transfers || [],
      instapay: data.instapay || [],
      summary: data.summary || null,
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
            <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '16px', margin: 0 }}>{shift.employee_name || shift.users?.name}</p>
            <p style={{ color: '#fff', fontSize: '12px', opacity: 0.8, margin: 0 }}>
              {shift.date} | {shift.start_time ? new Date(shift.start_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''}
              {shift.end_time ? ' ← ' + new Date(shift.end_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ' ← لسه شغال'}
            </p>
            {shift.closed_by_name && (
              <p style={{ color: '#fff', fontSize: '11px', opacity: 0.75, margin: '2px 0 0' }}>أغلقها: {shift.closed_by_name}</p>
            )}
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
              <h3 style={{ ...styles.sectionTitle, marginTop: '16px' }}>Instapay</h3>
              <div style={styles.detailCard}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{instagram?.opening || 0}</p></div>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{instagram?.closing || 0}</p></div>
                  <div style={styles.detailItem}>
                    <p style={styles.detailLabel}>الفرق</p>
                    <p style={{ ...styles.detailValue, color: ((Number(instagram?.closing) || 0) - (Number(instagram?.opening) || 0)) >= 0 ? C.green : C.red }}>
                      {(Number(instagram?.closing) || 0) - (Number(instagram?.opening) || 0)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {detailsTab === 'transfers' && (
            <div>
              <h3 style={styles.sectionTitle}>التحويلات</h3>
              {transfers.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '20px' }}>مفيش تحويلات</p>}
              {transfers.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <p style={{ color: '#666' }}>إجمالي التحويلات المكتملة</p>
                    <p style={{ fontWeight: 'bold', color: C.blue, fontSize: '20px' }}>
                      {transfers.filter(t => t.status === 'completed').reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                </div>
              )}
              {transfers.map((t, i) => {
                const statusMap = {
                  completed: { label: 'مكتمل', bg: '#e8f5e9', color: '#2e7d32' },
                  pending: { label: 'معلق', bg: '#fff8e1', color: '#f57f17' },
                  ambiguous: { label: 'يحتاج مراجعة', bg: '#ffebee', color: '#c62828' },
                  failed: { label: 'فشل', bg: '#f1f5f9', color: '#64748b' },
                }
                const st = statusMap[t.status] || { label: t.status || 'غير معروف', bg: '#f1f5f9', color: '#475569' }
                const isReceive = t.is_receive === true
                return (
                  <div key={t.id || i} style={{ ...styles.detailCard, borderRight: `4px solid ${isReceive ? C.green : C.blue}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <p style={{ fontWeight: 'bold', color: isReceive ? C.green : C.blue, fontSize: '16px' }}>
                        {isReceive ? <><ArrowDownIcon /> وارد</> : <><ArrowUpIcon /> صادر</>} — {Number(t.amount).toLocaleString('en-US')} جنيه
                      </p>
                      <span style={{ backgroundColor: st.bg, color: st.color, padding: '2px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: '700' }}>{st.label}</span>
                    </div>
                    <p style={{ color: '#555', fontSize: '13px' }}>إلى: {t.to_number}</p>
                    {Number(t.commission) > 0 && (
                      <p style={{ color: C.green, fontWeight: '700', fontSize: '12px' }}>العمولة: {Number(t.commission).toLocaleString('en-US')} جنيه</p>
                    )}
                    {Number(t.service_fee) > 0 && (
                      <p style={{ color: C.red, fontWeight: '700', fontSize: '12px' }}>مصاريف الخدمة: {Number(t.service_fee).toLocaleString('en-US')} جنيه</p>
                    )}
                    <p style={{ color: '#aaa', fontSize: '12px' }}>{new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</p>
                  </div>
                )
              })}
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

          {detailsTab === 'profit' && (() => {
            const trComm = roundMoney(shiftDetails.summary?.transfers_commission_total || 0)
            const ipComm = roundMoney(shiftDetails.summary?.instapay_commission_total || 0)
            const svcFees = roundMoney(shiftDetails.summary?.transfers_service_fee_total || 0)
            const expectedNet = roundMoney(trComm + ipComm - svcFees)
            const diff = roundMoney(Number(profit || 0) - expectedNet)
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={styles.detailCard}>
                  <p style={{ fontWeight: 'bold', color: C.blue, marginBottom: '10px' }}>ملخص العمولات ومصاريف الشبكة</p>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', marginBottom: '6px' }}>
                    <span style={{ color: '#64748b' }}>عمولات التحويلات</span>
                    <span style={{ fontWeight: '700', color: C.green }} dir="ltr">{trComm.toLocaleString('en-US')} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', marginBottom: '6px' }}>
                    <span style={{ color: '#64748b' }}>عمولات Instapay</span>
                    <span style={{ fontWeight: '700', color: C.green }} dir="ltr">{ipComm.toLocaleString('en-US')} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', marginBottom: '6px' }}>
                    <span style={{ color: '#64748b' }}>مصاريف الخدمة (الشبكة)</span>
                    <span style={{ fontWeight: '700', color: C.red }} dir="ltr">{svcFees.toLocaleString('en-US')} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', borderTop: '1px solid #e2e8f0', paddingTop: '6px', marginBottom: '6px' }}>
                    <span style={{ fontWeight: '700', color: 'var(--slate-700)' }}>صافي العمولات المتوقعة</span>
                    <span style={{ fontWeight: '800', color: C.blue }} dir="ltr">{expectedNet.toLocaleString('en-US')} ج</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                    <span style={{ fontWeight: '700', color: 'var(--slate-700)' }}>الفرق عن صافي الربح الفعلي</span>
                    <span style={{ fontWeight: '800', color: diff >= 0 ? C.green : C.red }} dir="ltr">{diff.toLocaleString('en-US')} ج</span>
                  </div>
                </div>
                <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee' }}>
                  <p style={styles.profitLabel}>صافي الربح</p>
                  <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
                    <span dir="ltr">{profit?.toLocaleString('en-US')}</span> جنيه
                  </p>
                </div>
              </div>
            )
          })()}
        </div>
      </div>
    )
  }

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <button onClick={signOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', fontWeight: '600', color: '#e0e7ff', marginBottom: '2px' }}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 14, height: 14, color: '#fbbf24' }} />
            {timeGreeting.greeting}
          </span>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '18px', margin: 0 }}>{profile?.name}</p>
          <p style={{ color: '#fff', fontSize: '13px', opacity: 0.8, margin: 0 }}>مدير فرع — {profile?.branches?.name}</p>
        </div>
      </div>

      <div style={{ padding: '16px' }}>
        <div style={{
          ...styles.detailCard,
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '12px 14px',
          marginBottom: '14px',
          background: 'linear-gradient(135deg, #eef2ff 0%, #f8fafc 100%)',
          border: '1px solid #c7d2fe',
        }}>
          <div style={{
            width: '36px',
            height: '36px',
            borderRadius: '11px',
            backgroundColor: '#fff',
            border: '1px solid #e0e7ff',
            display: 'grid',
            placeItems: 'center',
            color: '#f59e0b',
            flex: 'none',
          }}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 19, height: 19 }} />
          </div>
          <div style={{ textAlign: 'right' }}>
            <p style={{ margin: 0, fontSize: '14.5px', fontWeight: '700', color: '#1e1b4b' }}>
              {timeGreeting.greeting}{profile?.name ? `، ${profile.name}` : ''}
            </p>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: 'var(--slate-500)', fontWeight: '500' }}>
              {timeGreeting.wish}
            </p>
          </div>
        </div>
        <h3 style={styles.sectionTitle}>ورديات فرعك</h3>
        <p style={{ color: '#888', fontSize: '14px', marginBottom: '12px' }}>{profile?.branches?.name}</p>

        {report && (
          <div style={{ ...styles.detailCard, background: 'linear-gradient(135deg, #eef2ff 0%, #ffffff 100%)', marginBottom: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <p style={{ fontWeight: '800', fontSize: '14px', color: 'var(--slate-800)', margin: 0 }}>ملخص الفرع</p>
              <span style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '600' }}>
                {report.total_shifts} وردية ({report.open_shifts} مفتوحة)
              </span>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={styles.detailItem}>
                <p style={styles.detailLabel}>صافي الربح</p>
                <p style={{ ...styles.detailValue, color: Number(report.total_profit) >= 0 ? C.green : C.red }}>
                  <span dir="ltr">{Number(report.total_profit || 0).toLocaleString('en-US')}</span> ج
                </p>
              </div>
              <div style={styles.detailItem}>
                <p style={styles.detailLabel}>التحويلات المكتملة</p>
                <p style={{ ...styles.detailValue, color: C.blue }}>
                  <span dir="ltr">{Number(report.transfers_completed_total || 0).toLocaleString('en-US')}</span> ج
                </p>
              </div>
            </div>
          </div>
        )}

        <div style={{ ...styles.detailCard, display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div>
              <label style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '700' }}>من تاريخ</label>
              <input type="date" lang="en" dir="ltr" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1.5px solid var(--slate-200)' }} />
            </div>
            <div>
              <label style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '700' }}>إلى تاريخ</label>
              <input type="date" lang="en" dir="ltr" value={dateTo} onChange={e => setDateTo(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1.5px solid var(--slate-200)' }} />
            </div>
          </div>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1.5px solid var(--slate-200)', backgroundColor: '#fff' }}>
            <option value="">كل الحالات</option>
            <option value="open">مفتوحة</option>
            <option value="closed">مغلقة</option>
          </select>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button onClick={() => { fetchBranchShifts({ from: dateFrom, to: dateTo, status: statusFilter }); fetchReport(dateFrom, dateTo) }}
              style={{ flex: 1, padding: '10px', backgroundColor: C.blue, color: '#fff', border: 'none', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
              تطبيق
            </button>
            <button onClick={() => { setDateFrom(''); setDateTo(''); setStatusFilter(''); fetchBranchShifts(); fetchReport('', '') }}
              style={{ flex: 1, padding: '10px', backgroundColor: 'var(--slate-200)', color: 'var(--slate-700)', border: 'none', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
              مسح
            </button>
            {shifts.length > 0 && (
              <button onClick={() => downloadCsv(`branch-shifts.csv`, buildShiftsCsv(shifts))}
                style={{ padding: '10px 14px', backgroundColor: 'var(--primary-light)', color: C.blue, border: 'none', borderRadius: '8px', fontWeight: '700', cursor: 'pointer' }}>
                CSV
              </button>
            )}
          </div>
        </div>

        {shifts.length === 0 && <p style={{ textAlign: 'center', color: '#aaa', padding: '40px' }}>مفيش ورديات</p>}

        {shifts.map(s => (
          <div key={s.id} style={{ ...styles.shiftCard, ...(selectedShift === s.id ? { borderRight: `4px solid ${C.blue}` } : {}) }}>
            <div onClick={() => loadShiftDetails(s)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 'bold', fontSize: '16px' }}>{s.employee_name || s.users?.name}</span>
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0 }}>
                  وردية رقم {s.shift_number || 1}{s.closed_by_name ? ` — أغلقها: ${s.closed_by_name}` : ''}
                </p>
                {s.net_profit != null && (
                  <span style={{
                    fontSize: '12px', fontWeight: '700', padding: '2px 8px', borderRadius: '12px',
                    backgroundColor: Number(s.net_profit) >= 0 ? '#e8f5e9' : '#ffebee',
                    color: Number(s.net_profit) >= 0 ? C.green : C.red,
                  }}>
                    صافي الربح: <span dir="ltr">{Number(s.net_profit).toLocaleString('en-US')}</span> جنيه
                  </span>
                )}
              </div>
            </div>

            {s.status === 'open' && (
              <button
                style={{ marginTop: '10px', width: '100%', padding: '8px', backgroundColor: C.red, color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}
                onClick={async (e) => {
                  e.stopPropagation()
                  if (!window.confirm(`إغلاق وردية ${s.employee_name || s.users?.name}؟`)) return
                  const { error } = await supabase.from('shifts').update({ status: 'closed', end_time: new Date().toISOString() }).eq('id', s.id)
                  if (error) {
                    alert('تعذر إغلاق الوردية: ' + error.message)
                    return
                  }
                  fetchBranchShifts({ from: dateFrom, to: dateTo, status: statusFilter })
                  fetchReport(dateFrom, dateTo)
                }}>
                إغلاق الوردية
              </button>
            )}
          </div>
        ))}

        {hasMore && (
          <button
            disabled={loadingMore}
            onClick={() => fetchBranchShifts({ from: dateFrom, to: dateTo, status: statusFilter, offset: shifts.length, append: true })}
            style={{ width: '100%', padding: '12px', backgroundColor: 'var(--slate-700)', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: '700', cursor: 'pointer', marginTop: '8px' }}>
            {loadingMore ? 'جاري التحميل...' : 'تحميل المزيد'}
          </button>
        )}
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
    padding: 'max(18px, env(safe-area-inset-top)) 16px 18px 16px',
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