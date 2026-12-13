export async function archiveWorkerReady() {
  if (!('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/archive-worker.js')
    if (navigator.serviceWorker.controller) return
    await new Promise<void>(resolve => {
      function finish() {
        clearTimeout(timeout)
        navigator.serviceWorker.removeEventListener('controllerchange', finish)
        resolve()
      }
      const timeout = setTimeout(finish, 5000)
      navigator.serviceWorker.addEventListener('controllerchange', finish)
      if (navigator.serviceWorker.controller) finish()
    })
  } catch { /* The direct file routes remain available when workers are disabled. */ }
}
