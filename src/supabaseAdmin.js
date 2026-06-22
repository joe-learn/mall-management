import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const serviceRoleKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MTg4ODE4NSwiZXhwIjoyMDk3NDY0MTg1fQ.C0O4KQjxrZcRGMI-fdWRnBeoiarxdSox7htU_egTkRg'

export const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
}) 