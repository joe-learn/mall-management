import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MTg4ODE4NSwiZXhwIjoyMDk3NDY0MTg1fQ.C0O4KQjxrZcRGMI-fdWRnBeoiarxdSox7htU_egTkRg'
const supabase = createClient(supabaseUrl, supabaseKey)

async function run() {
  console.log("Checking system_logs...")
  const { data: logs, error: err1 } = await supabase.from('system_logs').select('*').order('created_at', { ascending: false }).limit(5)
  if (err1) console.error("Error logs:", err1)
  else console.log(logs)

  console.log("\nChecking recent transfers...")
  const { data: transfers, error: err2 } = await supabase.from('transfers').select('*').order('created_at', { ascending: false }).limit(3)
  if (err2) console.error("Error transfers:", err2)
  else console.log(transfers)

  console.log("\nChecking recent sms_transactions...")
  const { data: sms, error: err3 } = await supabase.from('sms_transactions').select('*').order('created_at', { ascending: false }).limit(3)
  if (err3) console.error("Error sms:", err3)
  else console.log(sms)
}

run()
