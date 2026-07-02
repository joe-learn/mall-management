import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MTg4ODE4NSwiZXhwIjoyMDk3NDY0MTg1fQ.C0O4KQjxrZcRGMI-fdWRnBeoiarxdSox7htU_egTkRg'
const supabase = createClient(supabaseUrl, supabaseKey)

async function run() {
  const { error } = await supabase
    .from('sms_transactions')
    .insert({
      shift_id: '73f4cf3a-6e14-4bd0-9bfb-ffe65bca8ffa',
      wallet_index: 0,
      amount: 1,
      type: 'sent',
      sender: 'test',
      body: 'test',
      category: 'transfer_sent',
      transaction_ref: '123',
      network: 'vodafone',
      sim_number: '123'
    })
  
  if (error) {
    console.error("INSERT ERROR:", error)
  } else {
    console.log("INSERT SUCCESS!")
  }
}

run()
