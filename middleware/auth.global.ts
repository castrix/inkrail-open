export default defineNuxtRouteMiddleware(async (to, from) => {
  const guide = to.path === '/docs' || to.path.startsWith('/docs/')
  const publicGuide = useState('public-guide', () => false)
  // The server already grants access in this mode. A gallery exit over plain
  // HTTP has no service-worker offline fallback to resolve, either.
  const openInstance = useState('owner-auth-optional', () => false)
  const login = to.path === '/login'
  if (!login && import.meta.client && openInstance.value && !window.isSecureContext && /^\/sources\/(?:hitomi|nhentai)\//.test(from.path)) return
  const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined
  try {
    const session = await $fetch('/api/auth/me', { headers })
    openInstance.value = session.authBypass === true
    publicGuide.value = false
    if (login && openInstance.value) {
      const target = to.query.returnTo
      return navigateTo(typeof target === 'string' && /^\/(?![\/\\]|login(?:[/?#]|$))/.test(target) ? target : '/library', { replace: true })
    }
  } catch (error) {
    openInstance.value = false
    if (login) return
    if (guide) { publicGuide.value = true; return }
    if (import.meta.client && 'serviceWorker' in navigator) {
      const status = (error as { response?: { status: number } }).response?.status
      if (navigator.serviceWorker.controller && (!status || status >= 502)) {
        const match = to.path.match(/^\/novels\/([^/]+)(?:\/chapters\/([^/]+))?\/?$/)
        const fragment = match ? new URLSearchParams({book:decodeURIComponent(match[1]!), ...(match[2] ? {chapter:decodeURIComponent(match[2])} : {})}).toString() : ''
        return navigateTo('/offline.html#' + fragment, {external:true})
      }
    }
    return navigateTo({ path: '/login', query: { returnTo: to.fullPath } })
  }
})
