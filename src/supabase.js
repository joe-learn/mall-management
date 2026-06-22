import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im56dGViaHl2Zm9hcWJld29ubHVoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4ODgxODUsImV4cCI6MjA5NzQ2NDE4NX0.V1VAWhiTIrK32lEAJTIbDRoX4hq0qQly78Fb-J30dLU'

export const supabase = createClient(supabaseUrl, supabaseKey)