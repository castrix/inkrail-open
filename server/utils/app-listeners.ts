export type AppListener = { port: number, pid: number | null, addresses: string[] }

export function parseListeningPorts(output: string): AppListener[] {
  const grouped = new Map<number, { pids: Set<number>, addresses: Set<string> }>()
  for (const raw of output.split(/\r?\n/)) {
    const columns = raw.trim().split(/\s+/)
    if (columns[0]?.toUpperCase() !== 'TCP' || columns[3]?.toUpperCase() !== 'LISTENING') continue
    const endpoint = columns[1] || ''
    const separator = endpoint.lastIndexOf(':')
    const port = Number(endpoint.slice(separator + 1))
    if (separator < 0 || !Number.isInteger(port) || port < 1 || port > 65535) continue
    const address = endpoint.slice(0, separator).replace(/^\[|\]$/g, '')
    const pid = Number(columns[4])
    const entry = grouped.get(port) || { pids: new Set<number>(), addresses: new Set<string>() }
    entry.addresses.add(address)
    if (Number.isInteger(pid) && pid > 0) entry.pids.add(pid)
    grouped.set(port, entry)
  }
  return [...grouped.entries()]
    .map(([port, entry]) => ({ port, pid: entry.pids.values().next().value || null, addresses: [...entry.addresses] }))
    .sort((a, b) => a.port - b.port)
}

export function identifyWebApp(port: number, title = '', server = '') {
  const name = title.trim().slice(0, 90)
  return { name: name || `Web service on ${port}`, description: server.trim().slice(0, 100) || 'Local web application', icon: name ? name[0].toUpperCase() : String(port).slice(0, 2), known: false }
}
