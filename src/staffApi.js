import { supabase } from './supabase'

// All Auth-user changes (create / delete / suspend / reset password) go through the
// `manage-staff` Edge Function. The secret key stays on the server; the function only
// accepts calls from a signed-in admin.
export async function manageStaff(payload) {
  const { data, error } = await supabase.functions.invoke('manage-staff', { body: payload })

  if (error) {
    let message = error.message
    let code
    try {
      const body = await error.context?.json?.()
      if (body?.error) message = body.error
      code = body?.code
    } catch {
      // body wasn't JSON, keep the default message
    }
    return { error: message, code }
  }
  if (data?.error) return { error: data.error, code: data.code }
  return { data }
}

// Any signed-in user changes their own password. The server checks the current password,
// enforces the password rules and clears the "must change password" flag.
export function changeOwnPassword({ current, next }) {
  return manageStaff({ action: 'change_own_password', current_password: current, new_password: next })
}
