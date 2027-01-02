import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../supabase'
import { manageStaff } from '../staffApi'
import { useBackHandler } from '../navigation/backStack'
import StatusLabel from '../components/StatusLabel'
import { ArrowUpIcon, ArrowDownIcon, GreetingIcon } from '../components/Icons'
import { getTimeGreeting } from '../utils/greeting'
import { useAuth } from '../context/AuthContext'
import { buildShiftsCsv, downloadCsv } from '../utils/exportCsv'
import NumericInput from '../components/NumericInput'
import { formatCommissionRule } from '../utils/numbers'
import { roundMoney } from '../smsParser'

const C = {
  blue: 'var(--primary)',
  red: 'var(--danger)',
  green: 'var(--success)',
  white: '#ffffff',
  bg: 'var(--slate-50)',
}

export default function AdminDashboard() {
  const { profile, signOut } = useAuth()
  const [timeGreeting] = useState(() => getTimeGreeting())
  const [branches, setBranches] = useState([])
  const [selectedBranch, setSelectedBranch] = useState(null)
  const [shifts, setShifts] = useState([])
  const [selectedShift, setSelectedShift] = useState(null)
  const [shiftDetails, setShiftDetails] = useState(null)
  const [profit, setProfit] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('branches')
  const [detailsTab, setDetailsTab] = useState('fawry')

  const [employees, setEmployees] = useState([])
  const [newEmployee, setNewEmployee] = useState({ name: '', email: '', password: '', role: 'employee', branch_id: '' })
  const [addingEmployee, setAddingEmployee] = useState(false)
  const [editingEmployee, setEditingEmployee] = useState(null)

  const [auditLogs, setAuditLogs] = useState([])
  const [auditLoading, setAuditLoading] = useState(false)

  const [alerts, setAlerts] = useState([])
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [alertFilter, setAlertFilter] = useState('')

  const [showBranchMgr, setShowBranchMgr] = useState(false)
  const [newBranch, setNewBranch] = useState({ name: '', location: '' })
  const [editingBranch, setEditingBranch] = useState(null)

  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [hasMoreShifts, setHasMoreShifts] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [report, setReport] = useState(null)

  // Phone Back / the floating back button closes the shift-details screen.
  useBackHandler(!!shiftDetails, () => { setShiftDetails(null); setProfit(null) })

  const fetchReport = useCallback(async (branchId, from, to) => {
    const { data, error } = await supabase.rpc('get_branch_report', {
      p_branch_id: branchId || null,
      p_date_from: from || null,
      p_date_to: to || null,
    })
    if (!error && data) {
      setReport(data)
    }
  }, [])

  const fetchBranches = useCallback(async () => {
    const { data } = await supabase.from('branches').select('*').order('name')
    setBranches(data || [])
    setLoading(false)
  }, [])

  const fetchEmployees = useCallback(async () => {
    const { data } = await supabase.from('users').select('*, branches(name)').order('created_at')
    setEmployees(data || [])
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchBranches()
    fetchEmployees()
    fetchReport(null, '', '')
  }, [fetchBranches, fetchEmployees, fetchReport])

  async function fetchAuditLogs() {
    setAuditLoading(true)
    const { data, error } = await supabase.rpc('list_audit_logs', { p_limit: 50 })
    if (error) {
      alert('تعذر تحميل سجل التدقيق: ' + error.message)
    } else {
      setAuditLogs(data || [])
    }
    setAuditLoading(false)
  }

  async function fetchAlerts(eventType = alertFilter) {
    setAlertsLoading(true)
    const { data, error } = await supabase.rpc('list_system_logs', {
      p_limit: 50,
      p_event_type: eventType || null,
    })
    if (error) {
      alert('تعذر تحميل التنبيهات: ' + error.message)
    } else {
      setAlerts(data || [])
    }
    setAlertsLoading(false)
  }

  async function addBranch() {
    const name = newBranch.name.trim()
    if (!name) { alert('اكتب اسم الفرع'); return }
    const { error } = await supabase.from('branches').insert({
      name,
      location: newBranch.location.trim() || null,
    })
    if (error) { alert('تعذر إضافة الفرع: ' + error.message); return }
    setNewBranch({ name: '', location: '' })
    fetchBranches()
    fetchReport(selectedBranch, dateFrom, dateTo)
  }

  async function saveEditBranch() {
    const name = editingBranch.name.trim()
    if (!name) { alert('اكتب اسم الفرع'); return }
    const sendVal = Math.max(0, Number(editingBranch.send_commission_value) || 0)
    const sendMin = Math.max(0, Number(editingBranch.send_commission_min) || 0)
    const recvVal = Math.max(0, Number(editingBranch.receive_commission_value) || 0)
    const recvMin = Math.max(0, Number(editingBranch.receive_commission_min) || 0)
    const { error } = await supabase.from('branches').update({
      name,
      location: (editingBranch.location || '').trim() || null,
      send_commission_type: editingBranch.send_commission_type === 'fixed' ? 'fixed' : 'percent',
      send_commission_value: roundMoney(sendVal),
      send_commission_min: roundMoney(sendMin),
      receive_commission_type: editingBranch.receive_commission_type === 'fixed' ? 'fixed' : 'percent',
      receive_commission_value: roundMoney(recvVal),
      receive_commission_min: roundMoney(recvMin),
    }).eq('id', editingBranch.id)
    if (error) { alert('تعذر تعديل الفرع: ' + error.message); return }
    setEditingBranch(null)
    fetchBranches()
    fetchEmployees()
  }

  async function resetEmployeePassword(emp) {
    const pw = window.prompt(`اكتب كلمة سر مؤقتة لـ ${emp.name} (8 حروف أو أكثر):`)
    if (!pw) return
    if (pw.length < 8) { alert('كلمة السر لازم تكون 8 حروف على الأقل'); return }
    const { error } = await manageStaff({ action: 'set_password', id: emp.id, password: pw })
    if (error) { alert('حصل خطأ: ' + error); return }
    alert('تم تغيير كلمة السر ✅ (هيطلب منه اختيار كلمة سر جديدة عند الدخول)')
    fetchEmployees()
  }

  async function toggleEmployeeActive(emp) {
    const nextActive = emp.is_active === false
    const msg = nextActive
      ? `تفعيل حساب ${emp.name}؟`
      : `إيقاف حساب ${emp.name} فوراً؟ (هيفقد الوصول للنظام لحظياً بدون حذف أي سجل)`
    if (!window.confirm(msg)) return
    const { error } = await manageStaff({ action: 'set_active', id: emp.id, active: nextActive })
    if (error) { alert('حصل خطأ: ' + error); return }
    alert(nextActive ? 'تم تفعيل الحساب ✅' : 'تم إيقاف الحساب فوراً ✅')
    fetchEmployees()
  }

  async function fetchShifts(branchId, opts = {}) {
    const from = opts.from !== undefined ? opts.from : dateFrom
    const to = opts.to !== undefined ? opts.to : dateTo
    const st = opts.status !== undefined ? opts.status : statusFilter
    const append = opts.append === true
    const offset = append ? shifts.length : 0

    if (!append) {
      setSelectedBranch(branchId)
      setSelectedShift(null)
      setShiftDetails(null)
      setProfit(null)
    } else {
      setLoadingMore(true)
    }

    const { data, error } = await supabase.rpc('list_branch_shifts', {
      p_branch_id: branchId,
      p_limit: 30,
      p_offset: offset,
      p_date_from: from || null,
      p_date_to: to || null,
      p_status: st || null,
    })
    setLoadingMore(false)
    if (error) {
      alert('تعذر تحميل الورديات: ' + error.message)
      if (!append) setShifts([])
      return
    }
    const rows = data || []
    setHasMoreShifts(rows.length === 30)
    setShifts(prev => (append ? [...prev, ...rows] : rows))
    if (!append) fetchReport(branchId, from, to)
  }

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

  async function addEmployee() {
    if (!newEmployee.name || !newEmployee.email || !newEmployee.password || !newEmployee.branch_id) {
      alert('من فضلك املأ كل البيانات')
      return
    }
    setAddingEmployee(true)
    const { error } = await manageStaff({
      action: 'create',
      name: newEmployee.name,
      email: newEmployee.email,
      password: newEmployee.password,
      role: newEmployee.role,
      branch_id: newEmployee.branch_id,
    })
    if (error) { alert('حصل خطأ: ' + error); setAddingEmployee(false); return }
    alert('تم إضافة الموظف ✅')
    setNewEmployee({ name: '', email: '', password: '', role: 'employee', branch_id: '' })
    fetchEmployees()
    setAddingEmployee(false)
  }

  async function saveEditEmployee() {
    const { error } = await supabase.from('users')
      .update({ name: editingEmployee.name, role: editingEmployee.role, branch_id: editingEmployee.branch_id })
      .eq('id', editingEmployee.id)
    if (error) {
      alert('حصل خطأ: ' + error.message)
      return
    }
    setEditingEmployee(null)
    fetchEmployees()
  }

  async function deleteEmployee(id) {
    if (!window.confirm('هل تريد حذف هذا الموظف؟')) return
    const { error, code } = await manageStaff({ action: 'delete', id })
    if (error) {
      if (code === 'HAS_HISTORY') {
        if (window.confirm(error + '\n\nتحب توقف الحساب بدل المسح؟')) {
          const res = await manageStaff({ action: 'set_active', id, active: false })
          alert(res.error ? 'حصل خطأ: ' + res.error : 'تم إيقاف الحساب ✅')
        }
      } else {
        alert('حصل خطأ: ' + error)
      }
      return
    }
    setEmployees(employees.filter(e => e.id !== id))
  }

  if (loading) return <div style={styles.center}>جاري التحميل...</div>

  // شاشة تفاصيل الوردية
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

        {/* الربح في الأعلى */}
        <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee', margin: '16px 16px 0', borderRadius: 'var(--radius-lg)' }}>
          <p style={styles.profitLabel}>صافي الربح</p>
          <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
            <span dir="ltr">{profit?.toLocaleString('en-US')}</span> جنيه
          </p>
        </div>

        {/* تبويبات التفاصيل */}
        <div className="app-tabs" style={{ ...styles.tabs, overflowX: 'auto', marginTop: '16px' }}>
          {detailTabs.map(t => (
            <button key={t.key} onClick={() => setDetailsTab(t.key)}
              style={{ ...styles.tab, ...(detailsTab === t.key ? styles.activeTab : {}), whiteSpace: 'nowrap', fontSize: '13px' }}>
              {t.label}
            </button>
          ))}
        </div>

        <div key={detailsTab} style={styles.content}>

          {/* الفوري */}
          {detailsTab === 'fawry' && (
            <div>
              <h3 style={styles.sectionTitle}>الفوري</h3>
              {fawry.map((m, i) => (
                <div key={i} style={styles.detailCard}>
                  <p style={styles.detailCardTitle}>{m.machine_name}</p>
                  <div style={styles.detailGrid}>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{m.opening}</p></div>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>إضافة</p><p style={styles.detailValue}>{m.additions}</p></div>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>تحصيل</p><p style={styles.detailValue}>{m.collections}</p></div>
                    <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{m.closing}</p></div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* الدرج */}
          {detailsTab === 'drawer' && (
            <div>
              <h3 style={styles.sectionTitle}>الدرج</h3>
              <div style={styles.detailCard}>
                <div style={styles.detailGrid}>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{drawer?.opening || 0}</p></div>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{drawer?.closing || 0}</p></div>
                </div>
              </div>

              <h3 style={{ ...styles.sectionTitle, marginTop: '16px' }}>حركات الدرج</h3>
              {movements.length === 0 && <p style={styles.emptyText}>مفيش حركات</p>}
              {movements.map((m, i) => (
                <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${m.type === 'in' ? C.green : C.red}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <p style={{ fontWeight: 'bold', color: m.type === 'in' ? C.green : C.red }}>
                      {m.type === 'in' ? <><ArrowDownIcon /> داخل</> : <><ArrowUpIcon /> خارج</>} — {m.amount} جنيه
                    </p>
                  </div>
                  {m.description && <p style={{ color: '#666', fontSize: '13px' }}>{m.description}</p>}
                </div>
              ))}
            </div>
          )}

          {/* المحافظ */}
          {detailsTab === 'wallets' && (
            <div>
              <h3 style={styles.sectionTitle}>المحافظ</h3>
              {wallets.map((w, i) => (
                <div key={i} style={styles.detailCard}>
                  <p style={styles.detailCardTitle}>{w.wallet_name}</p>
                  <div style={styles.detailGrid}>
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
                <div style={styles.detailGrid}>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>البداية</p><p style={styles.detailValue}>{instagram?.opening || 0}</p></div>
                  <div style={styles.detailItem}><p style={styles.detailLabel}>النهاية</p><p style={styles.detailValue}>{instagram?.closing || 0}</p></div>
                  <div style={styles.detailItem}>
                    <p style={styles.detailLabel}>الفرق</p>
                    <p style={{ ...styles.detailValue, color: C.green }}>
                      {(Number(instagram?.closing) || 0) - (Number(instagram?.opening) || 0)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* التحويلات */}
          {detailsTab === 'transfers' && (
            <div>
              <h3 style={styles.sectionTitle}>تحويلات المحافظ</h3>
              {transfers.length === 0 && <p style={styles.emptyText}>مفيش تحويلات</p>}

              {/* إجمالي التحويلات المكتملة */}
              {transfers.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ color: '#666', fontSize: '14px' }}>إجمالي التحويلات المكتملة</p>
                    <p style={{ fontSize: '22px', fontWeight: 'bold', color: C.blue }}>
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
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <span style={{ backgroundColor: st.bg, color: st.color, padding: '2px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: '700' }}>{st.label}</span>
                        {t.network && <span style={{ backgroundColor: C.blue, color: '#fff', padding: '2px 8px', borderRadius: '12px', fontSize: '12px' }}>{t.network}</span>}
                      </div>
                    </div>
                    <p style={{ color: '#555', fontSize: '13px' }}>إلى: {t.to_number}</p>
                    <p style={{ color: '#888', fontSize: '12px' }}>من: {t.from_number}</p>
                    {Number(t.commission) > 0 && (
                      <p style={{ color: C.green, fontWeight: '700', fontSize: '12px' }}>العمولة: {Number(t.commission).toLocaleString('en-US')} جنيه</p>
                    )}
                    {Number(t.service_fee) > 0 && (
                      <p style={{ color: C.red, fontWeight: '700', fontSize: '12px' }}>مصاريف الخدمة: {Number(t.service_fee).toLocaleString('en-US')} جنيه</p>
                    )}
                    {t.sms_body && <p style={{ color: '#64748b', fontSize: '12px', marginTop: '4px', backgroundColor: '#f8fafc', padding: '6px 8px', borderRadius: '6px' }}>{t.sms_body}</p>}
                    <p style={{ color: '#aaa', fontSize: '12px' }}>
                      {new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                )
              })}
            </div>
          )}

          {/* Instapay */}
          {detailsTab === 'instapay' && (
            <div>
              <h3 style={styles.sectionTitle}>عمليات Instapay</h3>
              {instapay.length === 0 && <p style={styles.emptyText}>مفيش عمليات</p>}

              {instapay.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ color: '#666', fontSize: '14px' }}>إجمالي الاستقبال</p>
                    <p style={{ fontSize: '20px', fontWeight: 'bold', color: C.green }}>
                      {instapay.filter(t => t.type !== 'out').reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <p style={{ color: '#666', fontSize: '14px' }}>إجمالي الإرسال</p>
                    <p style={{ fontSize: '20px', fontWeight: 'bold', color: C.red }}>
                      {instapay.filter(t => t.type === 'out').reduce((s, t) => s + Number(t.amount), 0).toLocaleString('en-US')} جنيه
                    </p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', borderTop: '1px solid #ccc', paddingTop: '8px' }}>
                    <p style={{ color: '#666', fontSize: '14px', fontWeight: 'bold' }}>الصافي</p>
                    {(() => {
                      const net = instapay.reduce((s, t) => s + (t.type === 'out' ? -Number(t.amount) : Number(t.amount)), 0);
                      return (
                        <p style={{ fontSize: '20px', fontWeight: 'bold', color: net >= 0 ? C.green : C.red }}>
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
                    {t.note && <p style={{ color: '#888', fontSize: '13px' }}>{t.note}</p>}
                    <p style={{ color: '#aaa', fontSize: '12px' }}>
                      {new Date(t.created_at).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {/* الربح التفصيلي */}
          {detailsTab === 'profit' && (
            <div>
              <h3 style={styles.sectionTitle}>تفاصيل الربح</h3>

              {/* البداية */}
              <div style={styles.detailCard}>
                <p style={{ fontWeight: 'bold', color: C.red, marginBottom: '10px' }}>البداية الإجمالية</p>
                {fawry.map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (بداية)</span>
                    <span style={styles.profitRowValue}>{Number(m.opening).toLocaleString('en-US')}</span>
                  </div>
                ))}
                {fawry.map((m, i) => Number(m.additions) > 0 && (
                  <div key={`add-${i}`} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (إضافة)</span>
                    <span style={styles.profitRowValue}>{Number(m.additions).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>الدرج (بداية)</span>
                  <span style={styles.profitRowValue}>{Number(drawer?.opening || 0).toLocaleString('en-US')}</span>
                </div>
                {wallets.map((w, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{w.wallet_name} (بداية)</span>
                    <span style={styles.profitRowValue}>{Number(w.opening).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>Instapay (بداية)</span>
                  <span style={styles.profitRowValue}>{Number(instagram?.opening || 0).toLocaleString('en-US')}</span>
                </div>
                {movements.filter(m => m.type === 'in').map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>داخل الدرج</span>
                    <span style={styles.profitRowValue}>{Number(m.amount).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={{ ...styles.profitRow, borderTop: '2px solid #eee', paddingTop: '8px', marginTop: '4px' }}>
                  <span style={{ fontWeight: 'bold', color: C.red }}>الإجمالي</span>
                  <span style={{ fontWeight: 'bold', color: C.red, fontSize: '18px' }}>
                    {(() => {
                      let t = 0
                      fawry.forEach(m => { t += Number(m.opening || 0) + Number(m.additions || 0) })
                      t += Number(drawer?.opening || 0)
                      wallets.forEach(w => { t += Number(w.opening || 0) })
                      t += Number(instagram?.opening || 0)
                      movements.filter(m => m.type === 'in').forEach(m => { t += Number(m.amount || 0) })
                      return t.toLocaleString('en-US')
                    })()} جنيه
                  </span>
                </div>
              </div>

              {/* النهاية */}
              <div style={styles.detailCard}>
                <p style={{ fontWeight: 'bold', color: C.green, marginBottom: '10px' }}>النهاية الإجمالية</p>
                {fawry.map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (نهاية)</span>
                    <span style={styles.profitRowValue}>{Number(m.closing).toLocaleString('en-US')}</span>
                  </div>
                ))}
                {fawry.map((m, i) => Number(m.collections) > 0 && (
                  <div key={`col-${i}`} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (تحصيل)</span>
                    <span style={styles.profitRowValue}>{Number(m.collections).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>الدرج (نهاية)</span>
                  <span style={styles.profitRowValue}>{Number(drawer?.closing || 0).toLocaleString('en-US')}</span>
                </div>
                {wallets.map((w, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{w.wallet_name} (نهاية)</span>
                    <span style={styles.profitRowValue}>{Number(w.closing).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>Instapay (نهاية)</span>
                  <span style={styles.profitRowValue}>{Number(instagram?.closing || 0).toLocaleString('en-US')}</span>
                </div>
                {movements.filter(m => m.type === 'out').map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>خارج الدرج</span>
                    <span style={styles.profitRowValue}>{Number(m.amount).toLocaleString('en-US')}</span>
                  </div>
                ))}
                <div style={{ ...styles.profitRow, borderTop: '2px solid #eee', paddingTop: '8px', marginTop: '4px' }}>
                  <span style={{ fontWeight: 'bold', color: C.green }}>الإجمالي</span>
                  <span style={{ fontWeight: 'bold', color: C.green, fontSize: '18px' }}>
                    {(() => {
                      let t = 0
                      fawry.forEach(m => { t += Number(m.closing || 0) + Number(m.collections || 0) })
                      t += Number(drawer?.closing || 0)
                      wallets.forEach(w => { t += Number(w.closing || 0) })
                      t += Number(instagram?.closing || 0)
                      movements.filter(m => m.type === 'out').forEach(m => { t += Number(m.amount || 0) })
                      return t.toLocaleString('en-US')
                    })()} جنيه
                  </span>
                </div>
              </div>

              {/* ملخص العمولات ومصاريف الشبكة */}
              {(() => {
                const trComm = roundMoney(shiftDetails.summary?.transfers_commission_total || 0)
                const ipComm = roundMoney(shiftDetails.summary?.instapay_commission_total || 0)
                const svcFees = roundMoney(shiftDetails.summary?.transfers_service_fee_total || 0)
                const expectedNet = roundMoney(trComm + ipComm - svcFees)
                const diff = roundMoney(Number(profit || 0) - expectedNet)
                return (
                  <div style={styles.detailCard}>
                    <p style={{ fontWeight: 'bold', color: C.blue, marginBottom: '10px' }}>ملخص العمولات ومصاريف الشبكة</p>
                    <div style={styles.profitRow}>
                      <span style={styles.profitRowLabel}>عمولات التحويلات</span>
                      <span style={{ ...styles.profitRowValue, color: C.green }} dir="ltr">{trComm.toLocaleString('en-US')} ج</span>
                    </div>
                    <div style={styles.profitRow}>
                      <span style={styles.profitRowLabel}>عمولات Instapay</span>
                      <span style={{ ...styles.profitRowValue, color: C.green }} dir="ltr">{ipComm.toLocaleString('en-US')} ج</span>
                    </div>
                    <div style={styles.profitRow}>
                      <span style={styles.profitRowLabel}>مصاريف الخدمة (الشبكة)</span>
                      <span style={{ ...styles.profitRowValue, color: C.red }} dir="ltr">{svcFees.toLocaleString('en-US')} ج</span>
                    </div>
                    <div style={{ ...styles.profitRow, borderTop: '1px solid #eee', paddingTop: '8px', marginTop: '4px' }}>
                      <span style={{ fontWeight: '700', color: 'var(--slate-700)' }}>صافي العمولات المتوقعة</span>
                      <span style={{ fontWeight: '800', color: C.blue }} dir="ltr">{expectedNet.toLocaleString('en-US')} ج</span>
                    </div>
                    <div style={styles.profitRow}>
                      <span style={{ fontWeight: '700', color: 'var(--slate-700)' }}>الفرق عن صافي الربح الفعلي</span>
                      <span style={{ fontWeight: '800', color: diff >= 0 ? C.green : C.red }} dir="ltr">{diff.toLocaleString('en-US')} ج</span>
                    </div>
                  </div>
                )
              })()}

              {/* الربح النهائي */}
              <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee' }}>
                <p style={styles.profitLabel}>صافي الربح</p>
                <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
                  <span dir="ltr">{profit?.toLocaleString('en-US')}</span> جنيه
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div style={styles.container}>
      <style>{`
        button:active { transform: scale(0.96) !important; }
        
        @keyframes shimmer {
          0% { background-position: -200% center; }
          100% { background-position: 200% center; }
        }
        
        .shimmer-btn {
          background: linear-gradient(90deg, var(--primary) 0%, var(--primary-hover) 40%, var(--primary) 60%, var(--primary) 100%);
          background-size: 200% auto;
          animation: shimmer 2s linear infinite;
          color:white !important;
        }
        
        .shimmer-btn-red {
          background: linear-gradient(90deg, var(--danger) 0%, var(--danger-hover) 40%, var(--danger) 60%, var(--danger) 100%);
          background-size: 200% auto;
          animation: shimmer 2s linear infinite;
          color:white !important;
        }
      `}
      </style>
      <div style={styles.header}>
        <button onClick={signOut} style={styles.logoutBtn}>خروج</button>
        <div style={{ textAlign: 'right' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12.5px', fontWeight: '600', color: '#e0e7ff', marginBottom: '2px' }}>
            <GreetingIcon period={timeGreeting.period} style={{ width: 14, height: 14, color: '#fbbf24' }} />
            {timeGreeting.greeting}{profile?.name ? `، ${profile.name}` : ''}
          </span>
          <p style={{ ...styles.headerTitle, fontSize: '17px', margin: 0 }}>لوحة تحكم الأدمن</p>
        </div>
      </div>

      <div className="app-tabs" style={styles.tabs}>
        {[
          { key: 'branches', label: 'الفروع' },
          { key: 'employees', label: 'الموظفين' },
          { key: 'alerts', label: 'التنبيهات' },
          { key: 'audit', label: 'سجل التدقيق' },
        ].map(t => (
          <button key={t.key} onClick={() => {
            setActiveTab(t.key)
            if (t.key === 'audit') fetchAuditLogs()
            if (t.key === 'alerts') fetchAlerts()
          }}
            style={{ ...styles.tab, ...(activeTab === t.key ? styles.activeTab : {}), fontSize: '13px', padding: '10px 10px' }}>
            {t.label}
          </button>
        ))}
      </div>

      <div style={styles.content}>

        {activeTab === 'branches' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ ...styles.sectionTitle, marginBottom: 0 }}>اختار الفرع</h3>
              <button style={{ ...styles.editBtn, minHeight: '36px' }} onClick={() => setShowBranchMgr(v => !v)}>
                {showBranchMgr ? 'إخفاء الإدارة' : 'إدارة الفروع'}
              </button>
            </div>

            {showBranchMgr && (
              <div style={styles.card}>
                <p style={{ fontWeight: '800', fontSize: '14px', color: 'var(--slate-800)', margin: 0 }}>إضافة فرع جديد</p>
                <input style={styles.input} placeholder="اسم الفرع" value={newBranch.name}
                  onChange={e => setNewBranch({ ...newBranch, name: e.target.value })} />
                <input style={styles.input} placeholder="الموقع (اختياري)" value={newBranch.location}
                  onChange={e => setNewBranch({ ...newBranch, location: e.target.value })} />
                <button style={styles.addBtn} className="shimmer-btn" onClick={addBranch}>إضافة فرع</button>
                {branches.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--slate-200)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {branches.map(b => (
                      <div key={b.id}>
                        {editingBranch?.id === b.id ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <input style={styles.input} value={editingBranch.name}
                              onChange={e => setEditingBranch({ ...editingBranch, name: e.target.value })} />
                            <input style={styles.input} placeholder="الموقع (اختياري)" value={editingBranch.location || ''}
                              onChange={e => setEditingBranch({ ...editingBranch, location: e.target.value })} />
                            <div style={{ backgroundColor: '#f8fafc', border: '1px solid var(--slate-200)', borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                              <p style={{ margin: 0, fontWeight: '700', fontSize: '13px', color: 'var(--slate-700)' }}>إعدادات عمولة الإرسال</p>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <select style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                  value={editingBranch.send_commission_type || 'percent'}
                                  onChange={e => setEditingBranch({ ...editingBranch, send_commission_type: e.target.value })}>
                                  <option value="percent">نسبة مئوية %</option>
                                  <option value="fixed">مبلغ ثابت ج</option>
                                </select>
                                <NumericInput style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                  placeholder="القيمة"
                                  value={editingBranch.send_commission_value ?? 0}
                                  onValueChange={val => setEditingBranch({ ...editingBranch, send_commission_value: val })} />
                                {(editingBranch.send_commission_type || 'percent') === 'percent' && (
                                  <NumericInput style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                    placeholder="حد أدنى ج"
                                    value={editingBranch.send_commission_min ?? 0}
                                    onValueChange={val => setEditingBranch({ ...editingBranch, send_commission_min: val })} />
                                )}
                              </div>
                              <p style={{ margin: '4px 0 0', fontWeight: '700', fontSize: '13px', color: 'var(--slate-700)' }}>إعدادات عمولة الاستقبال</p>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <select style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                  value={editingBranch.receive_commission_type || 'percent'}
                                  onChange={e => setEditingBranch({ ...editingBranch, receive_commission_type: e.target.value })}>
                                  <option value="percent">نسبة مئوية %</option>
                                  <option value="fixed">مبلغ ثابت ج</option>
                                </select>
                                <NumericInput style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                  placeholder="القيمة"
                                  value={editingBranch.receive_commission_value ?? 0}
                                  onValueChange={val => setEditingBranch({ ...editingBranch, receive_commission_value: val })} />
                                {(editingBranch.receive_commission_type || 'percent') === 'percent' && (
                                  <NumericInput style={{ ...styles.input, flex: 1, padding: '8px', fontSize: '13px' }}
                                    placeholder="حد أدنى ج"
                                    value={editingBranch.receive_commission_min ?? 0}
                                    onValueChange={val => setEditingBranch({ ...editingBranch, receive_commission_min: val })} />
                                )}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button style={styles.saveEditBtn} className="shimmer-btn" onClick={saveEditBranch}>حفظ</button>
                              <button style={styles.cancelBtn} onClick={() => setEditingBranch(null)}>إلغاء</button>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <div>
                              <p style={{ fontWeight: '700', fontSize: '14px', margin: 0 }}>{b.name}</p>
                              {b.location && <p style={{ fontSize: '12px', color: 'var(--slate-500)', margin: 0 }}>{b.location}</p>}
                              <p style={{ fontSize: '12px', color: 'var(--primary)', margin: '2px 0 0', fontWeight: '600' }}>
                                {(Number(b.send_commission_value) > 0 || Number(b.receive_commission_value) > 0)
                                  ? `الإرسال: ${formatCommissionRule(b, 'send')} • الاستقبال: ${formatCommissionRule(b, 'receive')}`
                                  : 'العمولات: غير محددة (0)'}
                              </p>
                            </div>
                            <button style={styles.editBtn} onClick={() => setEditingBranch({ ...b })}>تعديل</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={styles.branchGrid}>
              {branches.map(b => (
                <button key={b.id} onClick={() => fetchShifts(b.id)}
                  style={{ ...styles.branchBtn, ...(selectedBranch === b.id ? styles.activeBranch : {}) }}>
                  {b.name}
                </button>
              ))}
            </div>

            {report && (
              <div style={{ ...styles.card, marginTop: '16px', background: 'linear-gradient(135deg, #eef2ff 0%, #ffffff 100%)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <p style={{ fontWeight: '800', fontSize: '14px', color: 'var(--slate-800)', margin: 0 }}>
                    {selectedBranch ? 'ملخص الفرع' : 'ملخص كل الفروع'}
                  </p>
                  <span style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '600' }}>
                    {report.total_shifts} وردية ({report.open_shifts} مفتوحة)
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div style={styles.detailItem}>
                    <p style={styles.detailLabel}>إجمالي صافي الربح</p>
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
                {!selectedBranch && report.by_branch?.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--slate-200)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {report.by_branch.map(br => (
                      <div key={br.branch_id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                        <span style={{ fontWeight: '700', color: 'var(--slate-700)' }}>{br.branch_name} ({br.shifts_count})</span>
                        <span style={{ fontWeight: '800', color: Number(br.total_profit) >= 0 ? C.green : C.red }} dir="ltr">
                          {Number(br.total_profit || 0).toLocaleString('en-US')} ج
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={styles.card}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '700' }}>من تاريخ</label>
                  <input style={{ ...styles.input, padding: '8px 10px', fontSize: '14px' }} type="date" lang="en" dir="ltr" value={dateFrom}
                    onChange={e => setDateFrom(e.target.value)} />
                </div>
                <div>
                  <label style={{ fontSize: '12px', color: 'var(--slate-500)', fontWeight: '700' }}>إلى تاريخ</label>
                  <input style={{ ...styles.input, padding: '8px 10px', fontSize: '14px' }} type="date" lang="en" dir="ltr" value={dateTo}
                    onChange={e => setDateTo(e.target.value)} />
                </div>
              </div>
              <select style={{ ...styles.input, padding: '8px 10px', fontSize: '14px' }} value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}>
                <option value="">كل الحالات</option>
                <option value="open">مفتوحة</option>
                <option value="closed">مغلقة</option>
              </select>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button style={{ ...styles.saveEditBtn, padding: '10px' }} className="shimmer-btn"
                  onClick={() => {
                    if (selectedBranch) fetchShifts(selectedBranch, { from: dateFrom, to: dateTo, status: statusFilter })
                    else fetchReport(null, dateFrom, dateTo)
                  }}>تطبيق الفلتر</button>
                <button style={{ ...styles.cancelBtn, padding: '10px' }}
                  onClick={() => {
                    setDateFrom(''); setDateTo(''); setStatusFilter('')
                    if (selectedBranch) fetchShifts(selectedBranch, { from: '', to: '', status: '' })
                    else fetchReport(null, '', '')
                  }}>مسح</button>
                {shifts.length > 0 && (
                  <button style={{ ...styles.editBtn, minHeight: '40px' }}
                    onClick={() => downloadCsv(`shifts-${selectedBranch || 'all'}.csv`, buildShiftsCsv(shifts))}>
                    تصدير CSV
                  </button>
                )}
              </div>
            </div>

            {shifts.length > 0 && (
              <div>
                <h3 style={{ ...styles.sectionTitle, marginTop: '20px' }}>الورديات</h3>
                {shifts.map(s => (
                  <div key={s.id} style={{ ...styles.shiftCard, ...(selectedShift === s.id ? styles.activeShift : {}) }}>
                    <div onClick={() => loadShiftDetails(s)}>
                      <div style={styles.shiftRow}>
                        <span style={styles.shiftName}>{s.employee_name || s.users?.name}</span>
                        <span style={{ ...styles.shiftStatus, color: s.status === 'open' ? C.green : C.red }}>
                          <StatusLabel open={s.status === 'open'} />
                        </span>
                      </div>
                      <div style={styles.shiftRow}>
                        <p style={styles.shiftDate}>{s.date}</p>
                        <p style={styles.shiftDate}>
                          {s.start_time ? new Date(s.start_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ''}
                          {s.end_time ? ' ← ' + new Date(s.end_time).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) : ' ← لسه شغال'}
                        </p>
                      </div>
                      <div style={{ ...styles.shiftRow, marginTop: '6px' }}>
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
                          if (!window.confirm(`هل تريد إغلاق وردية ${s.employee_name || s.users?.name}؟`)) return
                          const { error } = await supabase.from('shifts')
                            .update({ status: 'closed', end_time: new Date().toISOString() })
                            .eq('id', s.id)
                          if (error) {
                            alert('تعذر إغلاق الوردية: ' + error.message)
                            return
                          }
                          fetchShifts(selectedBranch)
                        }}>
                        إغلاق الوردية
                      </button>
                    )}
                  </div>
                ))}
                {hasMoreShifts && (
                  <button style={{ ...styles.addBtn, backgroundColor: 'var(--slate-700)', marginTop: '8px' }}
                    disabled={loadingMore}
                    onClick={() => fetchShifts(selectedBranch, { append: true })}>
                    {loadingMore ? 'جاري التحميل...' : 'تحميل المزيد'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'employees' && (
          <div>
            <h3 style={styles.sectionTitle}>إضافة موظف جديد</h3>
            <div style={styles.card}>
              {[
                { placeholder: 'الاسم', field: 'name', type: 'text' },
                { placeholder: 'البريد الإلكتروني', field: 'email', type: 'email' },
                { placeholder: 'كلمة السر', field: 'password', type: 'password' },
              ].map(f => (
                <input key={f.field} style={styles.input} type={f.type} placeholder={f.placeholder}
                  value={newEmployee[f.field]}
                  onChange={e => setNewEmployee({ ...newEmployee, [f.field]: e.target.value })} />
              ))}
              <select style={styles.input} value={newEmployee.role}
                onChange={e => setNewEmployee({ ...newEmployee, role: e.target.value })}>
                <option value="employee">موظف</option>
                <option value="branch_manager">مدير فرع</option>
              </select>
              <select style={styles.input} value={newEmployee.branch_id}
                onChange={e => setNewEmployee({ ...newEmployee, branch_id: e.target.value })}>
                <option value="">اختار الفرع</option>
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <button style={styles.addBtn} className="shimmer-btn" onClick={addEmployee} disabled={addingEmployee}>
                {addingEmployee ? 'جاري الإضافة...' : 'إضافة موظف'}
              </button>
            </div>

            <h3 style={{ ...styles.sectionTitle, marginTop: '20px' }}>الموظفين الحاليين</h3>
            {employees.map(e => (
              <div key={e.id}>
                {editingEmployee?.id === e.id ? (
                  <div style={styles.card}>
                    <input style={styles.input} value={editingEmployee.name}
                      onChange={x => setEditingEmployee({ ...editingEmployee, name: x.target.value })} />
                    <select style={styles.input} value={editingEmployee.role}
                      onChange={x => setEditingEmployee({ ...editingEmployee, role: x.target.value })}>
                      <option value="employee">موظف</option>
                      <option value="branch_manager">مدير فرع</option>
                    </select>
                    <select style={styles.input} value={editingEmployee.branch_id}
                      onChange={x => setEditingEmployee({ ...editingEmployee, branch_id: x.target.value })}>
                      {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                    <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                      <button style={styles.saveEditBtn} className="shimmer-btn" onClick={saveEditEmployee}>حفظ</button>
                      <button style={styles.cancelBtn} className="shimmer-btn" onClick={() => setEditingEmployee(null)}>إلغاء</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ ...styles.employeeCard, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <p style={styles.employeeName}>{e.name}</p>
                        <p style={styles.employeeInfo}>
                          {e.branches?.name} — {e.role === 'admin' ? 'أدمن' : e.role === 'branch_manager' ? 'مدير فرع' : 'موظف'}
                        </p>
                      </div>
                      <span style={{
                        padding: '3px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: '700', flexShrink: 0,
                        backgroundColor: e.is_active === false ? '#ffebee' : '#e8f5e9',
                        color: e.is_active === false ? C.red : C.green,
                      }}>
                        {e.is_active === false ? 'موقوف' : 'نشط'}
                      </span>
                    </div>
                    {e.role !== 'admin' && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button style={styles.editBtn} className="shimmer-btn" onClick={() => setEditingEmployee({ ...e })}>تعديل</button>
                        <button style={{ ...styles.editBtn, backgroundColor: '#f59e0b', color: '#fff' }} onClick={() => resetEmployeePassword(e)}>كلمة سر</button>
                        <button style={{
                          ...styles.editBtn,
                          backgroundColor: e.is_active === false ? C.green : '#64748b',
                          color: '#fff',
                        }} onClick={() => toggleEmployeeActive(e)}>
                          {e.is_active === false ? 'تفعيل' : 'إيقاف'}
                        </button>
                        <button style={styles.deleteBtn} className="shimmer-btn-red" onClick={() => deleteEmployee(e.id)}>حذف</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {activeTab === 'alerts' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ ...styles.sectionTitle, marginBottom: 0 }}>تنبيهات الرسائل والأخطاء</h3>
              <button style={{ ...styles.editBtn, minHeight: '38px' }} onClick={() => fetchAlerts(alertFilter)} disabled={alertsLoading}>
                {alertsLoading ? 'جاري التحديث...' : 'تحديث'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', marginBottom: '12px', paddingBottom: '4px' }}>
              {[
                { key: '', label: 'الكل' },
                { key: 'fraud_attempt', label: 'احتيال' },
                { key: 'orphan_sms', label: 'غير مطابق' },
                { key: 'transfer_ambiguous', label: 'غامض' },
                { key: 'error', label: 'أخطاء' },
              ].map(f => (
                <button key={f.key} onClick={() => { setAlertFilter(f.key); fetchAlerts(f.key) }}
                  style={{
                    padding: '6px 12px', borderRadius: '16px', border: '1px solid var(--slate-200)', cursor: 'pointer',
                    fontSize: '13px', fontWeight: '700', whiteSpace: 'nowrap',
                    backgroundColor: alertFilter === f.key ? C.blue : '#fff',
                    color: alertFilter === f.key ? '#fff' : 'var(--slate-700)',
                  }}>
                  {f.label}
                </button>
              ))}
            </div>
            {alertsLoading && alerts.length === 0 && <p style={styles.emptyText}>جاري التحميل...</p>}
            {!alertsLoading && alerts.length === 0 && <p style={styles.emptyText}>مفيش تنبيهات</p>}
            {alerts.map(a => {
              const sevMap = {
                fraud_attempt: { label: 'محاولة احتيال', bg: '#ffebee', color: '#c62828' },
                error: { label: 'خطأ', bg: '#ffebee', color: '#c62828' },
                orphan_sms: { label: 'رسالة غير مطابقة', bg: '#fff8e1', color: '#f57f17' },
                transfer_ambiguous: { label: 'تحويل غامض', bg: '#fff8e1', color: '#f57f17' },
              }
              const sev = sevMap[a.event_type] || { label: a.event_type, bg: '#e3f2fd', color: '#1565c0' }
              return (
                <div key={a.id} style={styles.detailCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ backgroundColor: sev.bg, color: sev.color, padding: '2px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: '700' }}>
                      {sev.label}
                    </span>
                    <span style={{ color: 'var(--slate-400)', fontSize: '12px' }}>
                      {new Date(a.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' })}
                    </span>
                  </div>
                  {a.description && <p style={{ color: 'var(--slate-800)', fontSize: '13px', margin: '8px 0 4px', fontWeight: '600' }}>{a.description}</p>}
                  <p style={{ color: 'var(--slate-500)', fontSize: '12px', margin: 0 }}>
                    {a.sim_number ? `شريحة: ${a.sim_number} — ` : ''}بواسطة: {a.actor_name || 'النظام'}
                  </p>
                </div>
              )
            })}
          </div>
        )}
        {activeTab === 'audit' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ ...styles.sectionTitle, marginBottom: 0 }}>سجل التدقيق</h3>
              <button style={{ ...styles.editBtn, minHeight: '38px' }} onClick={fetchAuditLogs} disabled={auditLoading}>
                {auditLoading ? 'جاري التحديث...' : 'تحديث'}
              </button>
            </div>
            {auditLoading && auditLogs.length === 0 && <p style={styles.emptyText}>جاري التحميل...</p>}
            {!auditLoading && auditLogs.length === 0 && <p style={styles.emptyText}>مفيش أحداث مسجّلة لسه</p>}
            {auditLogs.map(log => {
              const tableLabels = {
                shifts: 'الورديات',
                transfers: 'التحويلات',
                drawer_movements: 'حركات الدرج',
                instapay_transactions: 'إنستاباي',
                users: 'المستخدمين',
              }
              const actionLabels = {
                INSERT: { label: 'إضافة', bg: '#e8f5e9', color: '#2e7d32' },
                UPDATE: { label: 'تعديل', bg: '#e3f2fd', color: '#1565c0' },
                DELETE: { label: 'حذف', bg: '#ffebee', color: '#c62828' },
              }
              const act = actionLabels[log.action] || { label: log.action, bg: '#f1f5f9', color: '#475569' }
              return (
                <div key={log.id} style={styles.detailCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <p style={{ fontWeight: '800', fontSize: '15px', color: 'var(--slate-900)', margin: 0 }}>
                      {tableLabels[log.table_name] || log.table_name}
                    </p>
                    <span style={{ backgroundColor: act.bg, color: act.color, padding: '2px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: '700' }}>
                      {act.label}
                    </span>
                  </div>
                  <p style={{ color: 'var(--slate-600)', fontSize: '13px', margin: '6px 0 2px' }}>
                    بواسطة: {log.actor_name || 'النظام'}{log.actor_role ? ` (${log.actor_role})` : ''}
                  </p>
                  <p style={{ color: 'var(--slate-400)', fontSize: '12px', margin: 0 }}>
                    {new Date(log.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' })}
                  </p>
                </div>
              )
            })}
          </div>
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
  center: {
    textAlign: 'center',
    marginTop: '80px',
    fontSize: '20px',
    fontWeight: '700',
    color: 'var(--slate-500)',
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
  headerTitle: { fontWeight: '800', fontSize: '20px', color: C.white },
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
  content: { padding: '20px 16px', animation: 'fadeInUp 0.4s ease-out' },
  sectionTitle: { fontSize: '18px', fontWeight: '800', marginBottom: '16px', color: 'var(--slate-900)', lineHeight: 1.4, paddingInlineStart: '12px', borderInlineStart: '4px solid var(--primary)' },
  branchGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' },
  branchBtn: {
    padding: '20px',
    fontSize: '15px',
    borderRadius: 'var(--radius-md)',
    border: '2px solid var(--slate-200)',
    backgroundColor: '#fff',
    cursor: 'pointer',
    fontWeight: '700',
    boxShadow: 'var(--shadow-sm)',
    transition: 'var(--transition)',
    color: 'var(--slate-700)',
  },
  activeBranch: {
    borderColor: 'var(--primary)',
    backgroundColor: 'var(--primary-light)',
    color: 'var(--primary)',
    boxShadow: '0 4px 12px rgba(79, 70, 229, 0.12)',
    transform: 'translateY(-1px)',
  },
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
  activeShift: {
    borderColor: 'var(--primary)',
    boxShadow: 'var(--shadow-md)',
  },
  shiftRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  shiftName: { fontWeight: '800', fontSize: '16px', color: 'var(--slate-900)' },
  shiftStatus: { fontSize: '13px', fontWeight: '700' },
  shiftDate: { color: 'var(--slate-500)', fontSize: '13px', marginTop: '4px' },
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
  card: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-lg)',
    padding: '16px',
    marginBottom: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    boxShadow: 'var(--shadow-md)',
    border: '1px solid var(--slate-200)',
  },
  input: {
    width: '100%',
    padding: '12px 16px',
    fontSize: '16px',
    borderRadius: 'var(--radius-md)',
    border: '2px solid var(--slate-200)',
    textAlign: 'right',
    boxSizing: 'border-box',
    transition: 'var(--transition)',
    outline: 'none',
  },
  addBtn: {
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
  employeeCard: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    marginBottom: '12px',
    boxShadow: 'var(--shadow-sm)',
    border: '1px solid var(--slate-200)',
  },
  employeeName: { fontWeight: '800', fontSize: '16px', color: 'var(--slate-900)' },
  employeeInfo: { color: 'var(--slate-500)', fontSize: '13px', marginTop: '4px' },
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
  detailCard: {
    backgroundColor: '#fff',
    borderRadius: 'var(--radius-md)',
    padding: '16px',
    marginBottom: '12px',
    boxShadow: 'var(--shadow-sm)',
    border: '1px solid var(--slate-200)',
  },
  detailCardTitle: { fontWeight: '800', fontSize: '15px', color: 'var(--slate-800)', marginBottom: '12px' },
  detailGrid: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  detailItem: {
    flex: 1,
    minWidth: '60px',
    textAlign: 'center',
    backgroundColor: 'var(--slate-50)',
    borderRadius: 'var(--radius-md)',
    padding: '10px',
    border: '1px solid var(--slate-200)',
  },
  detailLabel: { fontSize: '12px', color: 'var(--slate-500)', marginBottom: '4px', fontWeight: '600' },
  detailValue: { fontSize: '18px', fontWeight: '800', color: 'var(--slate-900)' },
  profitRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--slate-100)' },
  profitRowLabel: { fontSize: '13px', color: 'var(--slate-600)', fontWeight: '600' },
  profitRowValue: { fontSize: '14px', fontWeight: '700', color: 'var(--slate-900)' },
  emptyText: { textAlign: 'center', color: 'var(--slate-400)', fontSize: '14px', padding: '24px', fontWeight: '600' },
} 
