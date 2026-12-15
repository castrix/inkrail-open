import { describe, expect, it } from 'vitest'
import { directoryRows } from '../server/services/apps'
import { appLink, portScope, validAppPath, type AppDetails } from '../shared/utils/local-apps'
import { checkedStarter } from '../server/services/app-registry'
import { parseListeningPorts } from '../server/utils/app-listeners'

const saved:AppDetails={id:'id',revision:'rev',port:9012,name:'My dashboard',starter:'D:\\private\\launch.cmd',protocol:'http',path:'/dash'}
const preset={id:'media',name:'Media',description:'Media manager',port:8020,icon:'M',canRestart:true}
const ports={
  listeners:[
    {port:9012,pid:1,addresses:['0.0.0.0']},
    {port:3001,pid:2,addresses:['127.0.0.1']},
    {port:9011,pid:3,addresses:['192.168.1.20']},
    {port:9013,pid:4,addresses:['::1']}
  ],
  checks:new Map([
    [9012,{protocol:'http' as const,status:200,title:'Unexpected title',path:'/',server:'D'}],
    [3001,{protocol:'http' as const,status:200,title:'Photo album',path:'/',server:'D'}],
    [9013,{protocol:'https' as const,status:200,title:'Media',path:'/',server:'D'}]
  ]),
  checkedAt:1
}

describe('host app directory',()=>{
  it('keeps stopped presets and saved paths, matches exact ports, and hides startup details',()=>{
    const rows=directoryRows(ports,[saved],true,[preset])
    expect(rows).toHaveLength(5)
    expect(rows[0]).toMatchObject({kind:'saved',name:saved.name,port:9012,path:'/dash',running:true,canStart:true})
    expect(rows[1]).toMatchObject({kind:'preset',name:'Media',port:8020,running:false,canStart:true})
    expect(rows.filter(row=>row.port===9012)).toHaveLength(1)
    expect(rows.find(row=>row.port===9011)?.protocol).toBe('tcp')
    expect(rows.find(row=>row.port===9013)?.kind).toBe('found')
    expect(JSON.stringify(rows)).not.toMatch(/private|launch\.cmd|pid|Unexpected/)
    expect(directoryRows(ports,[saved],false,[preset]).find(row=>row.port===9011)).toBeUndefined()
    expect(directoryRows(null,[saved],true,[])[0]?.running).toBeNull()
  })
  it('opens wildcard web listeners on the current device address, and never links remote readers to loopback',()=>{
    const list=directoryRows(ports,[saved],true,[])
    const phone='inkrail.example'
    expect(appLink(list[0]!,phone)).toBe('http://inkrail.example:9012/dash')
    expect(appLink(list[0]!,'[::1]')).toBe('http://[::1]:9012/dash')
    expect(appLink(list[1]!,phone)).toBe('')
    expect(appLink(list[1]!,'localhost')).toBe('http://127.0.0.1:3001/')
    expect(appLink(list[2]!,phone)).toBe('')
    expect(appLink({...list[2]!,protocol:'https'},phone)).toBe('https://192.168.1.20:9011/')
    expect(appLink(list[3]!,'localhost')).toBe('https://[::1]:9013/')
    expect(portScope(['127.0.0.2','::1'])).toBe('local')
    expect(portScope(['::'])).toBe('network')
    expect(portScope(['127.0.0.1','192.168.1.2'])).toBe('lan')
  })
  it('refuses remote paths, host overrides, commands and ambiguous restart targets',async()=>{
    for (const path of ['//other.host','/\\bad','/foo?token=a','javascript:foo','/a\nb']) expect(validAppPath(path)).toBe(false)
    for (const input of ['powershell.exe','npm start','\\\\host\\share\\file.exe','C:\\Example\\start.cmd && dir','https://example.org']) {
      await expect(checkedStarter(input)).rejects.toMatchObject({statusCode:400})
    }
    const [row]=parseListeningPorts(' TCP 127.0.0.1:8001 0.0.0.0:0 LISTENING 24\n TCP [::1]:8001 [::]:0 LISTENING 25')
    expect(row?.pid).toBeNull()
  })
})
