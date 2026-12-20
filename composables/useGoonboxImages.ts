// One device preference, never an image address, cookie or account detail.
const preference = 'inkrail:goonbox:opening'

export function goonboxPage(value?: string) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.origin === 'https://goonbox.cr' && !url.username && !url.password &&
        /^\/img\/[a-zA-Z0-9_-]{4,80}\/?$/.test(url.pathname)) return url.origin + url.pathname
  } catch { /* An unknown destination stays in the normal reader. */ }
}

export function useGoonboxImages() {
  const device = useState<boolean>(preference)
  if (import.meta.client && device.value === undefined) {
    try { device.value = localStorage.getItem(preference) === 'device' }
    catch { device.value = false }
  }
  function chooseDevice(enabled: boolean) {
    device.value = enabled
    try { localStorage.setItem(preference,enabled ? 'device' : 'pc') } catch { /* session only */ }
  }
  return { device, chooseDevice }
}
