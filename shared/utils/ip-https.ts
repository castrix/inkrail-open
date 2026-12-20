export interface IpHttpsStatus {
  https?: string
  setup?: string
  ca?: { name: string, fingerprint: string, expires: number, expired: boolean, changed: boolean }
  ready: boolean
  action?: 'generate' | 'connect' | 'replace'
  problem?: string
}
