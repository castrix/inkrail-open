// Same-page filter, pagination and hash changes use inline loading states.
export default defineNuxtRouteMiddleware((to, from) => {
  if (import.meta.client && !useNuxtApp().isHydrating) {
    useState<boolean>('page-navigation').value = to.path !== from.path
  }
})
