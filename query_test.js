import { createClient } from '@supabase/supabase-js'
const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4ODgxODUsImV4cCI6MjA5NzQ2NDE4NX0.V1VAWhiTIrK32lEAJTIbDRoX4hq0qQly78Fb-J30dLU'
const supabase = createClient(supabaseUrl, supabaseKey)
async function run() {
  const { data, error } = await supabase.rpc('get_table_columns', { table_name: 'instapay_transactions' })
  if (error) {
    // If RPC doesn't exist, query from postgres or do a query select on all tables
    const { data: d2, error: e2 } = await supabase.from('instapay_transactions').select('*').limit(1)
    console.log("Keys:", d2 ? Object.keys(d2[0] || {}) : null, e2)
  } else {
    console.log(data)
  }
}
run()
