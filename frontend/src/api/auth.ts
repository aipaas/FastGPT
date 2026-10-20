import client from './client'

export async function login(username: string, password: string, remember = false) {
  const { data } = await client.post('/auth/login', { username, password, remember })
  return data as { success: boolean; token?: string; message?: string; name?: string; role?: string }
}

export async function getAuthStatus() {
  const { data } = await client.get('/auth/status')
  return data as { loggedIn: boolean; username?: string; name?: string; role?: string }
}

export async function logout() {
  await client.post('/auth/logout')
}

export async function changePassword(oldPassword: string, newPassword: string) {
  const { data } = await client.post('/auth/change-password', {
    old_password: oldPassword,
    new_password: newPassword,
  })
  return data as { success: boolean; message?: string }
}
