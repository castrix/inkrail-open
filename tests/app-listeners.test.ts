import { describe, expect, it } from 'vitest'
import { identifyWebApp, parseListeningPorts } from '../server/utils/app-listeners'

describe('app listener discovery', () => {
  it('parses and groups Windows IPv4 and IPv6 listeners', () => {
    const result = parseListeningPorts(`
      TCP    0.0.0.0:32400       0.0.0.0:0       LISTENING       41736
      TCP    [::]:32400          [::]:0          LISTENING       41736
      TCP    127.0.0.1:8080      0.0.0.0:0       LISTENING       1234
      TCP    127.0.0.1:50000     127.0.0.1:443   ESTABLISHED     99
    `)
    expect(result).toEqual([
      { port: 8080, pid: 1234, addresses: ['127.0.0.1'] },
      { port: 32400, pid: 41736, addresses: ['0.0.0.0', '::'] }
    ])
  })

  it('keeps the host out of discovery when a VPN also owns its port', () => {
    const sample = [
      'TCP 0.0.0.0:4010 0.0.0.0:0 LISTENING 100',
      'TCP 100.64.0.10:4010 0.0.0.0:0 LISTENING 200',
      'TCP 100.64.0.10:8080 0.0.0.0:0 LISTENING 200',
      'TCP 0.0.0.0:8080 0.0.0.0:0 LISTENING 300'
    ].join('\n')
    expect(parseListeningPorts(sample,100)).toEqual([
      {port:8080,pid:null,addresses:['100.64.0.10','0.0.0.0']}
    ])
  })

  it('takes names from the service without assigning a preset by port', () => {
    expect(identifyWebApp(32400).name).toBe('Web service on 32400')
    expect(identifyWebApp(43210, 'Example Notes').name).toBe('Example Notes')
  })
})
