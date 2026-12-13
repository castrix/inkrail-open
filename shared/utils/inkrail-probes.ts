export type InkrailResult = { latency: number, jitter: number, download: number, upload: number, testedAt: string, host: string }

export async function measureLatency(signal: AbortSignal) {
  const samples: number[] = []
  for (let index = 0; index <= 8; index++) {
    const started = performance.now()
    const response = await fetch('/api/speedtest/ping', { signal, cache: 'no-store' })
    if (!response.ok) throw new Error(`Latency probe returned HTTP ${response.status}`)
    await response.text()
    if (index) samples.push(performance.now() - started)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const jitter = samples.slice(1).reduce((sum, sample, i) => sum + Math.abs(sample - samples[i]!), 0) / 7
  return { latency: (sorted[3]! + sorted[4]!) / 2, jitter }
}

export function uploadProbe(payload: Uint8Array<ArrayBuffer>, signal: AbortSignal, progress: (amount: number) => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const xhr = new XMLHttpRequest()
    let sent = 0
    function record(total: number) {
      if (total > sent) progress(total - sent)
      sent = total
    }
    const abort = () => xhr.abort()
    xhr.open('POST', '/api/speedtest/upload')
    xhr.responseType = 'json'
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.upload.onprogress = event => record(event.loaded)
    xhr.onerror = () => reject(new Error('Upload connection failed'))
    xhr.onabort = () => reject(new DOMException('Stopped', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    xhr.onload = () => {
      if (xhr.status !== 200 || xhr.response?.received !== payload.byteLength) {
        reject(new Error(`Upload was not confirmed (HTTP ${xhr.status})`))
        return
      }
      record(payload.byteLength)
      resolve()
    }
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(payload)
  })
}
