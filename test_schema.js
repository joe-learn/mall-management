import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MTg4ODE4NSwiZXhwIjoyMDk3NDY0MTg1fQ.C0O4KQjxrZcRGMI-fdWRnBeoiarxdSox7htU_egTkRg'
const supabase = createClient(supabaseUrl, supabaseKey)

async function run() {
  const res = await fetch(`${supabaseUrl}/rest/v1/sms_transactions?select=*&limit=1`, {
    headers: {
      'apikey': supabaseKey,
      'Authorization': `Bearer ${supabaseKey}`
    }
  })
  const text = await res.text()
  console.log("Response:", text)

  // We can just try to insert a dummy row without employee_id to see if it works, or with it.
  const { error } = await supabase.from('sms_transactions').insert([{ shift_id: '73f4cf3a-6e14-4bd0-9bfb-ffe65bca8ffa', amount: 0 }])
  console.log("Insert test:", error)
}
run()
