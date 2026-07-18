import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://nztebhyvfoaqbewonluh.supabase.co'
const supabaseKey = 'sb_publishable_8EBxVEHDq2AGu9ntSoe4_A_mWV08LmI'

export const supabase = createClient(supabaseUrl, supabaseKey)