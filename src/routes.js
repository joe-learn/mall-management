// Where each signed-in user lands.
export function homeFor(profile) {
  if (!profile) return '/login'
  if (profile.must_change_password) return '/change-password'
  if (profile.role === 'admin') return '/admin'
  if (profile.role === 'branch_manager') return '/branch'
  return '/shift'
}
