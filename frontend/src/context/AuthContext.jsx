import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import api, { SUPER_ADMIN_SCOPE_KEY, TOKEN_KEY, errorMessage, getSuperAdminScope } from '../lib/api'

const defaultAuthValue = {
  user: null,
  onboarding: null,
  loading: false,
  superAdminScope: null,
  enterDepartmentWorkspace: () => {},
  exitDepartmentWorkspace: () => {},
  login: async () => {},
  completeFirstLoginSetup: async () => {},
  bootstrapAdmin: async () => {},
  loginWithGoogle: async () => {},
  devLogin: async () => {},
  logout: () => {},
  refresh: async () => {},
  setOnboarding: () => {},
}

const AuthContext = createContext(defaultAuthValue)

export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState(null)
  // For students: which registration steps are done { profile, face, courses, complete }
  const [onboarding, setOnboarding] = useState(null)
  const [loading, setLoading] = useState(() => Boolean(sessionStorage.getItem(TOKEN_KEY)))
  const [superAdminScope, setSuperAdminScope] = useState(() => getSuperAdminScope())

  const enterDepartmentWorkspace = useCallback((dept, scopeType) => {
    const next = { dept: String(dept || 'CSE').toUpperCase(), scopeType: scopeType === 'student' ? 'student' : 'system' }
    sessionStorage.setItem(SUPER_ADMIN_SCOPE_KEY, JSON.stringify(next))
    setSuperAdminScope(next)
    queryClient.clear()
  }, [queryClient])

  const exitDepartmentWorkspace = useCallback(() => {
    sessionStorage.removeItem(SUPER_ADMIN_SCOPE_KEY)
    setSuperAdminScope(null)
    queryClient.clear()
  }, [queryClient])

  const clearSession = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(SUPER_ADMIN_SCOPE_KEY)
    setSuperAdminScope(null)
    setUser(null)
    setOnboarding(null)
    queryClient.clear()
  }, [queryClient])

  const logout = useCallback(() => {
    const token = sessionStorage.getItem(TOKEN_KEY)
    if (token) {
      api
        .post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` }, skipNetworkRetry: true })
        .catch(() => {})
    }
    clearSession()
  }, [clearSession])

  // On page load: if a token is saved in this tab, ask the backend who we are
  useEffect(() => {
    if (!sessionStorage.getItem(TOKEN_KEY)) return
    api
      .get('/auth/me')
      .then(({ data }) => {
        setUser(data.user)
        setOnboarding(data.onboarding)
      })
      .catch(clearSession)
      .finally(() => setLoading(false))
  }, [clearSession])

  // Token expired while using the app
  useEffect(() => {
    window.addEventListener('auth:expired', clearSession)
    return () => window.removeEventListener('auth:expired', clearSession)
  }, [clearSession])

  const startSession = (data) => {
    sessionStorage.setItem(TOKEN_KEY, data.access_token)
    setUser(data.user)
    setOnboarding(data.onboarding)
    return { ...data.user, onboarding: data.onboarding }
  }

  const call = async (url, body) => {
    try {
      const { data } = await api.post(url, body)
      if (data?.requires_password_setup) {
        return data
      }
      return startSession(data)
    } catch (error) {
      throw new Error(errorMessage(error))
    }
  }

  // Teachers, students, and admins: email + password (or email + one-time access_code for first-time admin activation)
  const login = (email, password, access_code) => call('/auth/login', { email, password, access_code })
  const completeFirstLoginSetup = (email, access_code, new_password) =>
    call('/auth/first-login-setup', { email, access_code, new_password })
  const bootstrapAdmin = (email, name, password, access_code) =>
    call('/auth/bootstrap-admin', { email, name, password, access_code })

  // Students: Google access token (from popup flow). The BACKEND verifies it with Google's userinfo API.
  const loginWithGoogle = (credential) => call('/auth/google', { credential })

  // Testing without Google (only works while DEV_LOGIN_ENABLED=true on the backend)
  const devLogin = (email) => call('/auth/dev-login', { email })

  // Re-read the user after changing the profile, e.g. new name
  const refresh = async () => {
    const { data } = await api.get('/auth/me')
    setUser(data.user)
    setOnboarding(data.onboarding)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        onboarding,
        loading,
        superAdminScope,
        enterDepartmentWorkspace,
        exitDepartmentWorkspace,
        login,
        completeFirstLoginSetup,
        bootstrapAdmin,
        loginWithGoogle,
        devLogin,
        logout,
        refresh,
        setOnboarding,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext) || defaultAuthValue
