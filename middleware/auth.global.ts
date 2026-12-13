export default defineNuxtRouteMiddleware(async (to, from) => {
  if (to.path === '/login') return
  const guide = to.path === '/docs' || to.path.startsWith('/docs/')
  const publicGuide = useState('public-guide', () => false)
  // The server already grants access in this mode. A gallery exit over plain
  // HTTP has no service-worker offline fallback to resolve, either.
  const openInstance = useState('owner-auth-optional', () => import.meta.server && Boolean(useRuntimeConfig().authBypass))
  if (import.meta.client && openInstance.value && !window.isSecureContext && /^\/sources\/(?:hitomi|nhentai)\//.test(from.path)) return
  const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined
  try {
    await $fetch('/api/auth/me', { headers })
    publicGuide.value = false
  } catch (error) {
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
