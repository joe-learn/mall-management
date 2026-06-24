import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { supabaseAdmin } from '../supabaseAdmin'
import { useAuth } from '../context/AuthContext'

const C = {
  blue: '#1a237e',
  red: '#c62828',
  green: '#2e7d32',
  white: '#ffffff',
  bg: '#f0f2ff',
}

export default function AdminDashboard() {
  const { signOut } = useAuth()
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

  useEffect(() => {
    fetchBranches()
    fetchEmployees()
  }, [])

  async function fetchBranches() {
    const { data } = await supabase.from('branches').select('*')
    setBranches(data || [])
    setLoading(false)
  }

  async function fetchEmployees() {
    const { data } = await supabase.from('users').select('*, branches(name)')
    setEmployees(data || [])
  }

  async function fetchShifts(branchId) {
    setSelectedBranch(branchId)
    setSelectedShift(null)
    setShiftDetails(null)
    setProfit(null)
    const { data } = await supabase
      .from('shifts')
      .select('*, users(name)')
      .eq('branch_id', branchId)
      .order('date', { ascending: false })
      .limit(30)
    setShifts(data || [])
  }

  async function loadShiftDetails(shift) {
    setSelectedShift(shift.id)
    setDetailsTab('fawry')

    const [fawryData, drawerData, walletsData, movementsData, instaData, transfersData, instapayData] = await Promise.all([
      supabase.from('fawry').select('*').eq('shift_id', shift.id),
      supabase.from('drawer').select('*').eq('shift_id', shift.id).maybeSingle(),
      supabase.from('wallets').select('*').eq('shift_id', shift.id),
      supabase.from('drawer_movements').select('*').eq('shift_id', shift.id),
      supabase.from('instagram').select('*').eq('shift_id', shift.id).maybeSingle(),
      supabase.from('transfers').select('*').eq('shift_id', shift.id).order('created_at', { ascending: false }),
      supabase.from('instapay_transactions').select('*').eq('shift_id', shift.id).order('created_at', { ascending: false }),
    ])

    // حساب الربح
    let totalIn = 0
    let totalOut = 0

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

    setProfit(totalOut - totalIn)
    setShiftDetails({
      shift,
      fawry: fawryData.data || [],
      drawer: drawerData.data,
      wallets: walletsData.data || [],
      movements: movementsData.data || [],
      instagram: instaData.data,
      transfers: transfersData.data || [],
      instapay: instapayData.data || [],
    })
  }

  async function addEmployee() {
    if (!newEmployee.name || !newEmployee.email || !newEmployee.password || !newEmployee.branch_id) {
      alert('من فضلك املأ كل البيانات')
      return
    }
    setAddingEmployee(true)
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: newEmployee.email,
      password: newEmployee.password,
      email_confirm: true,
    })
    if (error) { alert('حصل خطأ: ' + error.message); setAddingEmployee(false); return }
    await supabase.from('users').insert({
      id: data.user.id,
      name: newEmployee.name,
      email: newEmployee.email,
      role: newEmployee.role,
      branch_id: newEmployee.branch_id,
    })
    alert('تم إضافة الموظف ✅')
    setNewEmployee({ name: '', email: '', password: '', role: 'employee', branch_id: '' })
    fetchEmployees()
    setAddingEmployee(false)
  }

  async function saveEditEmployee() {
    await supabase.from('users')
      .update({ name: editingEmployee.name, role: editingEmployee.role, branch_id: editingEmployee.branch_id })
      .eq('id', editingEmployee.id)
    setEditingEmployee(null)
    fetchEmployees()
  }

  async function deleteEmployee(id) {
  if (!window.confirm('هل تريد حذف هذا الموظف؟')) return
  
  // مسح كل الداتا المرتبطة أولاً
  const { data: empShifts } = await supabase
    .from('shifts').select('id').eq('employee_id', id)
  
  if (empShifts?.length) {
    const shiftIds = empShifts.map(s => s.id)
    await Promise.all([
      supabase.from('fawry').delete().in('shift_id', shiftIds),
      supabase.from('drawer').delete().in('shift_id', shiftIds),
      supabase.from('wallets').delete().in('shift_id', shiftIds),
      supabase.from('instagram').delete().in('shift_id', shiftIds),
      supabase.from('drawer_movements').delete().in('shift_id', shiftIds),
      supabase.from('sim_numbers').delete().in('shift_id', shiftIds),
      supabase.from('transfers').delete().in('shift_id', shiftIds),
      supabase.from('instapay_transactions').delete().in('shift_id', shiftIds),
    ])
    await supabase.from('shifts').delete().eq('employee_id', id)
  }

  await supabase.from('users').delete().eq('id', id)
  await supabaseAdmin.auth.admin.deleteUser(id)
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
            <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '16px', margin: 0 }}>{shift.users?.name}</p>
            <p style={{ color: '#fff', fontSize: '12px', opacity: 0.8, margin: 0 }}>
              {shift.date} | {shift.start_time ? new Date(shift.start_time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : ''}
              {shift.end_time ? ' ← ' + new Date(shift.end_time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : ' ← لسه شغال'}
            </p>
          </div>
        </div>

        {/* الربح في الأعلى */}
        <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee', margin: '0', borderRadius: '0' }}>
          <p style={styles.profitLabel}>صافي الربح</p>
          <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
            {profit?.toLocaleString('ar-EG')} جنيه
          </p>
        </div>

        {/* تبويبات التفاصيل */}
        <div style={{ ...styles.tabs, overflowX: 'auto' }}>
          {detailTabs.map(t => (
            <button key={t.key} onClick={() => setDetailsTab(t.key)}
              style={{ ...styles.tab, ...(detailsTab === t.key ? styles.activeTab : {}), whiteSpace: 'nowrap', fontSize: '13px' }}>
              {t.label}
            </button>
          ))}
        </div>

        <div style={styles.content}>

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
                      {m.type === 'in' ? '⬇️ داخل' : '⬆️ خارج'} — {m.amount} جنيه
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

              {/* إجمالي التحويلات */}
              {transfers.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8eaf6', border: `2px solid ${C.blue}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ color: '#666', fontSize: '14px' }}>إجمالي التحويلات</p>
                    <p style={{ fontSize: '22px', fontWeight: 'bold', color: C.blue }}>
                      {transfers.reduce((s, t) => s + Number(t.amount), 0).toLocaleString('ar-EG')} جنيه
                    </p>
                  </div>
                </div>
              )}

              {transfers.map((t, i) => (
                <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${C.blue}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ fontWeight: 'bold', color: C.blue, fontSize: '16px' }}>{Number(t.amount).toLocaleString('ar-EG')} جنيه</p>
                    <span style={{ backgroundColor: C.blue, color: '#fff', padding: '2px 8px', borderRadius: '12px', fontSize: '12px' }}>{t.network}</span>
                  </div>
                  <p style={{ color: '#555', fontSize: '13px' }}>إلى: {t.to_number}</p>
                  <p style={{ color: '#888', fontSize: '12px' }}>من: {t.from_number}</p>
                  <p style={{ color: '#aaa', fontSize: '12px' }}>
                    {new Date(t.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Instapay */}
          {detailsTab === 'instapay' && (
            <div>
              <h3 style={styles.sectionTitle}>عمليات Instapay</h3>
              {instapay.length === 0 && <p style={styles.emptyText}>مفيش عمليات</p>}

              {instapay.length > 0 && (
                <div style={{ ...styles.detailCard, backgroundColor: '#e8f5e9', border: `2px solid ${C.green}`, marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ color: '#666', fontSize: '14px' }}>إجمالي الاستقبال</p>
                    <p style={{ fontSize: '22px', fontWeight: 'bold', color: C.green }}>
                      {instapay.reduce((s, t) => s + Number(t.amount), 0).toLocaleString('ar-EG')} جنيه
                    </p>
                  </div>
                </div>
              )}

              {instapay.map((t, i) => (
                <div key={i} style={{ ...styles.detailCard, borderRight: `4px solid ${C.green}` }}>
                  <p style={{ fontWeight: 'bold', color: C.green, fontSize: '16px' }}>{Number(t.amount).toLocaleString('ar-EG')} جنيه</p>
                  {t.sender_name && <p style={{ color: '#555', fontSize: '13px' }}>من: {t.sender_name}</p>}
                  {t.phone && <p style={{ color: '#555', fontSize: '13px' }}>رقم: {t.phone}</p>}
                  {t.note && <p style={{ color: '#888', fontSize: '13px' }}>{t.note}</p>}
                  <p style={{ color: '#aaa', fontSize: '12px' }}>
                    {new Date(t.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              ))}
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
                    <span style={styles.profitRowValue}>{Number(m.opening).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                {fawry.map((m, i) => Number(m.additions) > 0 && (
                  <div key={`add-${i}`} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (إضافة)</span>
                    <span style={styles.profitRowValue}>{Number(m.additions).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>الدرج (بداية)</span>
                  <span style={styles.profitRowValue}>{Number(drawer?.opening || 0).toLocaleString('ar-EG')}</span>
                </div>
                {wallets.map((w, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{w.wallet_name} (بداية)</span>
                    <span style={styles.profitRowValue}>{Number(w.opening).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>Instapay (بداية)</span>
                  <span style={styles.profitRowValue}>{Number(instagram?.opening || 0).toLocaleString('ar-EG')}</span>
                </div>
                {movements.filter(m => m.type === 'in').map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>داخل الدرج</span>
                    <span style={styles.profitRowValue}>{Number(m.amount).toLocaleString('ar-EG')}</span>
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
                      return t.toLocaleString('ar-EG')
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
                    <span style={styles.profitRowValue}>{Number(m.closing).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                {fawry.map((m, i) => Number(m.collections) > 0 && (
                  <div key={`col-${i}`} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{m.machine_name} (تحصيل)</span>
                    <span style={styles.profitRowValue}>{Number(m.collections).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>الدرج (نهاية)</span>
                  <span style={styles.profitRowValue}>{Number(drawer?.closing || 0).toLocaleString('ar-EG')}</span>
                </div>
                {wallets.map((w, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>{w.wallet_name} (نهاية)</span>
                    <span style={styles.profitRowValue}>{Number(w.closing).toLocaleString('ar-EG')}</span>
                  </div>
                ))}
                <div style={styles.profitRow}>
                  <span style={styles.profitRowLabel}>Instapay (نهاية)</span>
                  <span style={styles.profitRowValue}>{Number(instagram?.closing || 0).toLocaleString('ar-EG')}</span>
                </div>
                {movements.filter(m => m.type === 'out').map((m, i) => (
                  <div key={i} style={styles.profitRow}>
                    <span style={styles.profitRowLabel}>خارج الدرج</span>
                    <span style={styles.profitRowValue}>{Number(m.amount).toLocaleString('ar-EG')}</span>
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
                      return t.toLocaleString('ar-EG')
                    })()} جنيه
                  </span>
                </div>
              </div>

              {/* الربح النهائي */}
              <div style={{ ...styles.profitCard, backgroundColor: profit >= 0 ? '#e8f5e9' : '#ffebee' }}>
                <p style={styles.profitLabel}>صافي الربح</p>
                <p style={{ ...styles.profitAmount, color: profit >= 0 ? C.green : C.red }}>
                  {profit?.toLocaleString('ar-EG')} جنيه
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
          background: linear-gradient(90deg, #1a237e 0%, #3949ab 40%, #1a237e 60%, #1a237e 100%);
          background-size: 200% auto;
          animation: shimmer 2s linear infinite;
        }
        
        .shimmer-btn-red {
          background: linear-gradient(90deg, #c62828 0%, #ef5350 40%, #c62828 60%, #c62828 100%);
          background-size: 200% auto;
          animation: shimmer 2s linear infinite;
        }
      `}
      </style>
      <div style={styles.header}>
        <button onClick={signOut} style={styles.logoutBtn}>خروج</button>
        <p style={styles.headerTitle}>لوحة الأدمن</p>
      </div>

      <div style={styles.tabs}>
        {[{ key: 'branches', label: 'الفروع' }, { key: 'employees', label: 'الموظفين' }].map(t => (
          <button key={t.key} onClick={() => setActiveTab(t.key)}
            style={{ ...styles.tab, ...(activeTab === t.key ? styles.activeTab : {}) }}>
            {t.label}
          </button>
        ))}
      </div>

      <div style={styles.content}>

        {activeTab === 'branches' && (
          <div>
            <h3 style={styles.sectionTitle}>اختار الفرع</h3>
            <div style={styles.branchGrid}>
              {branches.map(b => (
                <button key={b.id} onClick={() => fetchShifts(b.id)}
                  style={{ ...styles.branchBtn, ...(selectedBranch === b.id ? styles.activeBranch : {}) }}>
                  {b.name}
                </button>
              ))}
            </div>

            {shifts.length > 0 && (
              <div>
                <h3 style={{ ...styles.sectionTitle, marginTop: '20px' }}>الورديات</h3>
                {shifts.map(s => (
  <div key={s.id} style={{ ...styles.shiftCard, ...(selectedShift === s.id ? styles.activeShift : {}) }}>
    
    {/* معلومات الوردية — قابلة للضغط للتفاصيل */}
    <div onClick={() => loadShiftDetails(s)}>
      <div style={styles.shiftRow}>
        <span style={styles.shiftName}>{s.users?.name}</span>
        <span style={{ ...styles.shiftStatus, color: s.status === 'open' ? C.green : C.red }}>
          {s.status === 'open' ? '🟢 مفتوحة' : '🔴 مغلقة'}
        </span>
      </div>
      <div style={styles.shiftRow}>
        <p style={styles.shiftDate}>{s.date}</p>
        <p style={styles.shiftDate}>
          {s.start_time ? new Date(s.start_time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : ''}
          {s.end_time ? ' ← ' + new Date(s.end_time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : ' ← لسه شغال'}
        </p>
      </div>
      {/* رقم الوردية */}
      <p style={{ fontSize: '12px', color: '#aaa', marginTop: '4px' }}>
        وردية رقم {s.shift_number || 1}
      </p>
    </div>

    {/* زرار إغلاق للأدمن — بس لو مفتوحة */}
    {s.status === 'open' && (
      <button
        style={{ marginTop: '10px', width: '100%', padding: '8px', backgroundColor: C.red, color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}
        onClick={async (e) => {
          e.stopPropagation()
          if (!window.confirm(`هل تريد إغلاق وردية ${s.users?.name}؟`)) return
          await supabase.from('shifts')
            .update({ status: 'closed', end_time: new Date().toISOString() })
            .eq('id', s.id)
          fetchShifts(selectedBranch)
        }}>
        🔒 إغلاق الوردية
      </button>
    )}
  </div>
))}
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
                <option value="admin">أدمن</option>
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
                      <option value="admin">أدمن</option>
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
                  <div style={{ ...styles.employeeCard, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <p style={styles.employeeName}>{e.name}</p>
                      <p style={styles.employeeInfo}>
                        {e.branches?.name} — {e.role === 'admin' ? 'أدمن' : e.role === 'branch_manager' ? 'مدير فرع' : 'موظف'}
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button style={styles.editBtn} className="shimmer-btn" onClick={() => setEditingEmployee({ ...e })}>تعديل</button>
                      <button style={styles.deleteBtn} className="shimmer-btn-red" onClick={() => deleteEmployee(e.id)}>حذف</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const styles = {
  container: { maxWidth: '500px', margin: '0 auto', direction: 'rtl', paddingBottom: '40px', backgroundColor: '#f0f2ff', minHeight: '100vh' },
  center: { textAlign: 'center', marginTop: '50px', fontSize: '20px' },
  header: { backgroundColor: C.blue, color: C.white, padding: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 4px 15px rgba(26,35,126,0.4)' },
  headerTitle: { fontWeight: 'bold', fontSize: '20px', color: C.white },
  logoutBtn: { backgroundColor: 'transparent', border: '1px solid #fff', color: '#fff', padding: '8px 16px', borderRadius: '20px', cursor: 'pointer', fontSize: '14px' },
  tabs: { display: 'flex', backgroundColor: C.white, borderBottom: `3px solid ${C.blue}`, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' },
  tab: { flex: 1, padding: '16px', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '15px', color: '#666', fontWeight: 'bold', transition: 'all 0.2s' },
  activeTab: { color: C.white, backgroundColor: C.blue },
  content: { padding: '16px' },
  sectionTitle: { fontSize: '18px', fontWeight: 'bold', marginBottom: '14px', color: C.blue },
  branchGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' },
  branchBtn: {
    padding: '28px', fontSize: '16px', borderRadius: '14px',
    border: `2px solid #ddd`, backgroundColor: C.white,
    cursor: 'pointer', fontWeight: 'bold',
    boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
    transition: 'all 0.2s',
  },
  activeBranch: {
    borderColor: C.blue, backgroundColor: '#e8eaf6', color: C.blue,
    boxShadow: '0 6px 20px rgba(26,35,126,0.25)',
    transform: 'translateY(-2px)',
  },
  shiftCard: {
    backgroundColor: C.white, borderRadius: '14px', padding: '16px',
    marginBottom: '12px', cursor: 'pointer',
    boxShadow: '0 4px 15px rgba(26,35,126,0.1)',
    transition: 'all 0.2s',
    border: '1px solid #e8eaf6',
  },
  activeShift: { borderRight: `4px solid ${C.blue}`, boxShadow: '0 6px 20px rgba(26,35,126,0.2)' },
  shiftRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  shiftName: { fontWeight: 'bold', fontSize: '17px', color: '#222' },
  shiftStatus: { fontSize: '14px', fontWeight: 'bold' },
  shiftDate: { color: '#888', fontSize: '14px', marginTop: '4px' },
  profitCard: { borderRadius: '16px', padding: '28px', textAlign: 'center', marginTop: '16px', boxShadow: '0 6px 20px rgba(0,0,0,0.1)' },
  profitLabel: { fontSize: '15px', color: '#666', marginBottom: '8px' },
  profitAmount: { fontSize: '38px', fontWeight: 'bold' },
  card: {
    backgroundColor: C.white, borderRadius: '14px', padding: '18px',
    marginBottom: '14px', display: 'flex', flexDirection: 'column', gap: '12px',
    boxShadow: '0 4px 15px rgba(26,35,126,0.1)',
    border: '1px solid #e8eaf6',
  },
  input: {
    width: '100%', padding: '14px', fontSize: '16px',
    borderRadius: '10px', border: '1px solid #ddd',
    textAlign: 'right', boxSizing: 'border-box',
    boxShadow: 'inset 0 3px 6px rgba(0,0,0,0.08)',
    outline: 'none',
  },
  addBtn: {
    padding: '16px', backgroundColor: C.blue, color: C.white,
    border: 'none', borderRadius: '10px', fontSize: '17px',
    cursor: 'pointer', fontWeight: 'bold',
    boxShadow: '0 6px 15px rgba(26,35,126,0.35)',
    transition: 'all 0.2s',
  },
  employeeCard: {
    backgroundColor: C.white, borderRadius: '14px', padding: '16px',
    marginBottom: '12px',
    boxShadow: '0 4px 12px rgba(26,35,126,0.08)',
    border: '1px solid #e8eaf6',
  },
  employeeName: { fontWeight: 'bold', fontSize: '17px', color: '#222' },
  employeeInfo: { color: '#888', fontSize: '14px', marginTop: '4px' },
  editBtn: {
    padding: '8px 16px', backgroundColor: C.blue, color: C.white,
    border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px',
    boxShadow: '0 4px 10px rgba(26,35,126,0.3)',
    transition: 'all 0.2s',
  },
  deleteBtn: {
    padding: '8px 16px', backgroundColor: C.red, color: C.white,
    border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px',
    boxShadow: '0 4px 10px rgba(198,40,40,0.3)',
    transition: 'all 0.2s',
  },
  saveEditBtn: {
    flex: 1, padding: '12px', backgroundColor: C.blue, color: C.white,
    border: 'none', borderRadius: '10px', cursor: 'pointer', fontSize: '15px',
    boxShadow: '0 4px 10px rgba(26,35,126,0.3)',
  },
  cancelBtn: {
    flex: 1, padding: '12px', backgroundColor: '#888', color: C.white,
    border: 'none', borderRadius: '10px', cursor: 'pointer', fontSize: '15px',
  },
  detailCard: {
    backgroundColor: C.white, borderRadius: '14px', padding: '16px',
    marginBottom: '12px',
    boxShadow: '0 4px 15px rgba(26,35,126,0.1)',
    border: '1px solid #e8eaf6',
  },
  detailCardTitle: { fontWeight: 'bold', fontSize: '17px', color: C.blue, marginBottom: '12px' },
  detailGrid: { display: 'flex', gap: '10px', flexWrap: 'wrap' },
  detailItem: {
    flex: 1, minWidth: '60px', textAlign: 'center',
    backgroundColor: '#f5f5ff', borderRadius: '10px', padding: '10px',
    boxShadow: '0 2px 8px rgba(26,35,126,0.08)',
  },
  detailLabel: { fontSize: '12px', color: '#888', marginBottom: '6px' },
  detailValue: { fontSize: '20px', fontWeight: 'bold', color: '#222' },
  profitRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f0f0f0' },
  profitRowLabel: { fontSize: '14px', color: '#666' },
  profitRowValue: { fontSize: '16px', fontWeight: 'bold', color: '#222' },
  emptyText: { textAlign: 'center', color: '#aaa', fontSize: '15px', padding: '24px' },
} 
