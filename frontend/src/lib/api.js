import axios from 'axios'

export const TOKEN_KEY = 'token'
export const SUPER_ADMIN_SCOPE_KEY = 'super_admin_scope'

export function getSuperAdminScope() {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(SUPER_ADMIN_SCOPE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && parsed.dept && parsed.scopeType) return parsed
  } catch {
    // ignore invalid JSON
  }
  return null
}

// All backend calls go through this client. In development "/api" is forwarded
// to FastAPI by the Vite proxy (see vite.config.js).
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 180000,
})

// Attach the tab-scoped login token (and active Super Admin department scope, if any) to every request
api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(TOKEN_KEY)
  if (token) config.headers.Authorization = `Bearer ${token}`
  const scope = getSuperAdminScope()
  if (scope?.dept) {
    config.headers['X-Admin-Scope-Dept'] = scope.dept
  }
  config._retryCount = config._retryCount ?? 0
  return config
})

// Response interceptor: handle auth expiry + auto-retry on network errors
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config

    const isLoginCall = config?.url?.startsWith('/auth/')

    // If the token expired (401 on non-login calls), force logout
    if (error.response?.status === 401 && !isLoginCall) {
      window.dispatchEvent(new Event('auth:expired'))
      return Promise.reject(error)
    }

    // Retry on pure network errors (no response at all) for ALL requests.
    // This handles the server being momentarily unavailable.
    // We do NOT retry on actual HTTP error responses (4xx, 5xx).
    const isNetworkError = !error.response
    const maxRetries = 3
    if (isNetworkError && config && !config.skipNetworkRetry && config._retryCount < maxRetries) {
      config._retryCount += 1
      await new Promise((resolve) => setTimeout(resolve, 700))
      return api(config)
    }

    return Promise.reject(error)
  },
)

// Turns any request error into a readable sentence
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (!error.response) return 'Cannot reach the server. Is the backend running?'
  const detail = error.response.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0]
    return first?.msg ? `${first.loc?.slice(-1)[0] || 'Field'}: ${first.msg}` : fallback
  }
  if (error.response.status === 502 || error.response.status === 504) {
    return 'Cannot reach backend server. Please check your Windows tunnel URL or ensure backend is running.'
  }
  return fallback
}

// Field-level errors from the backend, e.g. { roll: 'Roll must be 7 digits' }
export const fieldErrors = (error) => error.response?.data?.errors ?? {}

// Helper to get scoped department from user role (or active Super Admin department workspace)
export function getScopedDept(user) {
  if (!user?.role) return null
  const role = user.role
  if (role === 'super_admin') {
    const scope = getSuperAdminScope()
    return scope?.dept || null
  }
  if (role === 'system_admin' || role === 'admin' || role === 'cse_system_admin' || role === 'cse_admin') return 'CSE'
  if (role === 'eee_system_admin' || role === 'eee_admin') return 'EEE'
  if (role.endsWith('_system_admin')) {
    return role.replace('_system_admin', '').toUpperCase()
  }
  if (role.endsWith('_admin')) {
    return role.replace('_admin', '').toUpperCase()
  }
  return null
}

export default api
