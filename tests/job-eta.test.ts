import { describe, expect, it } from 'vitest'
import { workerCounts } from '../shared/utils/worker-capacity'
import { remainingTime, finishTime } from '../shared/utils/job-eta'
import { projectQueue, type EstimateRow, type Runtime } from '../server/services/job-projection'
import { observe, pruneSamples, runtimeFor } from '../server/services/job-speed'

const now = Date.parse('2026-12-15T03:15:00Z')
const task = (id:string, values:Partial<EstimateRow> = {}):EstimateRow => ({
  id, type:'SCRAPE_CHAPTERS', novelId:id, source:'alpha', attempts:1, total:16, progress:2,
  priority:0, status:'PENDING', created:now-100000, updated:now, started:now-15000, ...values
})
function plan(rows:EstimateRow[], paced:string[] = [], n=2) {
  const times = new Map<string,Runtime>(rows.map(row => [row.id, row.id==='unknown'
    ? {ms:null,basis:'measuring'} : {ms:row.total*1000,basis:'history'}]))
  return projectQueue(rows,workerCounts(n),times,new Set(paced),now)
}

describe('workspace projection',()=>{
  it('places running and pending jobs by priority on parallel worker pools',()=>{
    const result = plan([task('a',{status:'RUNNING'}),task('b'),task('c',{priority:10,total:10}),task('d',{type:'DOWNLOAD_ARCHIVE',total:5})])
    expect(result.estimates.get('c')?.finishAt).toBe(now+10000)
    expect(result.estimates.get('b')?.finishAt).toBe(now+26000)
    expect(result.estimates.get('d')?.finishAt).toBe(now+5000)
    expect(result.summary).toEqual({finishAt:now+26000,asOf:now,timed:4,measuring:0,blocked:0})
  })
  it('does not reserve a free worker for a book or paced source still in use',()=>{
    const result=plan([task('a',{status:'RUNNING'}),task('b'),task('c',{source:'beta'})],['alpha'])
    expect(result.estimates.get('c')?.finishAt).toBe(now+16000)
    expect(result.estimates.get('b')?.finishAt).toBe(now+32000)
    const sameTitle=plan([task('a'),task('b',{novelId:'a',type:'DOWNLOAD_TORRENT'})])
    expect(sameTitle.summary.finishAt).toBe(now+32000)
  })
  it('keeps a scan batch in one slot and waits only for matching chapters',()=>{
    const scan={type:'EXTRACT_ENTITIES',novelId:'one',status:'RUNNING'}
    const translation={type:'TRANSLATE_CHAPTER',novelId:'one'}
    const result=plan([task('1',{...scan,chapterId:'one'}),task('2',{...scan,chapterId:'two'}),
      task('3',{...translation, chapterId:'two'}),task('4',{...translation,chapterId:'done'})])
    expect(result.estimates.get('3')?.finishAt).toBe(now+32000)
    expect(result.estimates.get('4')?.finishAt).toBe(now+16000)
    expect(result.summary.timed).toBe(4)
  })
  it('keeps held, stale and unmeasured work out of the timed subtotal',()=>{
    const result=plan([task('unknown',{status:'RUNNING'}),task('a',{novelId:'unknown'}),task('b'),
      task('c',{status:'RUNNING',updated:now-100000}),task('d',{status:'RATE_LIMITED'})])
    expect(result.summary).toMatchObject({timed:1,blocked:2,measuring:2,finishAt:now+16000})
    expect(result.estimates.get('a')?.finishAt).toBeNull()
    expect(plan([task('a')],[],0).summary).toMatchObject({timed:0,blocked:1,finishAt:null})
  })
  it('measures only work since the latest resume, including live changes and stalls',()=>{
    pruneSamples(new Set())
    const row=task('book',{attempts:3,status:'RUNNING',total:2766,progress:145})
    const sample=observe(row,now,[now-500,now-4000,now-7500,now-50000])
    expect(runtimeFor(row,now,100,3500,sample)).toEqual({ms:2621*3500-500,unitMs:3500,basis:'live'})
    const small=task('archive',{status:'RUNNING',type:'DOWNLOAD_ARCHIVE',attempts:2,total:1024,progress:500})
    expect(runtimeFor(small,now,undefined,0,observe(small,now)).basis).toBe('measuring')
    small.progress=600
    expect(runtimeFor(small,now+5000,undefined,0,observe(small,now+5000)).ms).toBe(424*50)
    expect(runtimeFor(small,now+80000,undefined,0,observe(small,now+80000)).basis).toBe('stalled')
    small.started=now+81000
    expect(observe(small,now+81000)?.unitMs).toBe(0)
  })
  it('uses pacing as a floor and avoids negative or fictitious times',()=>{
    expect(runtimeFor(task('x'),now,50,3500)).toMatchObject({ms:49000,basis:'pacing'})
    expect(runtimeFor(task('x',{status:'RUNNING',total:2}),now,50,0).basis).toBe('finishing')
    expect(runtimeFor(task('x',{status:'RUNNING',total:1,progress:0}),now,500,0).basis).toBe('measuring')
    expect(remainingTime(now-1,now)).toBe('Updating…')
    expect(remainingTime(now+59_100,now)).toBe('1m 00s')
    expect(remainingTime(now+3_620_000,now)).toBe('1h 00m 20s')
    expect(finishTime(now+3600000,now)).toBe('11:15 WIB')
    expect(finishTime(now+86400000,now)).toMatch(/16 Dec · 10:15 WIB/)
  })
})
