// Queue a scoped worker review. A pair nominates candidates only; neither the
// direction nor the chapter of disclosure can be supplied by the caller.
import { parseArgs } from 'node:util'
import prisma from '../server/lib/prisma'
import { completedPosition } from '../shared/utils/dictionary'
import { dictionaryMode } from '../server/services/dictionary/store'

const {values}=parseArgs({options:{
  novel:{type:'string'},alias:{type:'string',multiple:true},check:{type:'string',multiple:true},
  apply:{type:'boolean'},inline:{type:'boolean'}
}})
async function main() {
  const kind=values.check?'labels':'alias'
  const names=values.check || values.alias || []
  if (!values.novel || (values.check && values.alias) || !names.length || (kind==='alias' && names.length!==2))
    throw new Error('Use --novel <slug or id> (--alias <name> --alias <name> | --check <label> ...) [--apply] [--inline]')
  if (dictionaryMode()!=='consistent') throw new Error('Source dictionary mode is required')
  const book=await prisma.novel.findFirstOrThrow({
    where:{OR:[{id:values.novel},{slug:values.novel}]},select:{id:true,readingProgress:{include:{chapter:{select:{position:true}}}}}
  })
  const throughPosition=completedPosition(book.readingProgress)
  const people=await prisma.encyclopediaEntry.findMany({where:{novelId:book.id,type:'CHARACTER',
    ...(kind==='alias'?{firstPosition:{lte:throughPosition}}:{}),OR:[{originalName:{in:names}},{translatedName:{in:names}}]},
    select:{id:true,originalName:true,translatedName:true}})
  const entryIds=names.map(name=>{
    const matches=people.filter(p=>p.originalName===name || p.translatedName===name)
    if(matches.length!==1) throw new Error('Each name must match one available character')
    return matches[0]!.id
  })
  if(new Set(entryIds).size!==entryIds.length) throw new Error('Choose distinct characters')
  const job=await prisma.$transaction(async tx=>{
    if(await tx.scrapeJob.findFirst({where:{novelId:book.id,type:'RECONCILE_DICTIONARY',
      status:{in:['PENDING','RUNNING','CANCEL_REQUESTED','PAUSED']}}}))
      throw new Error('A dictionary review is already open for this novel')
    return tx.scrapeJob.create({data:{type:'RECONCILE_DICTIONARY',novelId:book.id,total:1,
      status:values.inline?'RUNNING':'PENDING',priority:1_000_000,
      payload:JSON.stringify({throughPosition,nameReview:{kind,entryIds,apply:!!values.apply}})}})
  })
  console.log(JSON.stringify({jobId:job.id,status:job.status,apply:!!values.apply}))
  if(!values.inline) return
  const heartbeat=setInterval(()=>void prisma.scrapeJob.updateMany({
    where:{id:job.id,status:'RUNNING'},data:{updatedAt:new Date()}
  }).catch(()=>{}),5000)
  try {
    const {processDictionaryReconcileJob}=await import('../server/services/encyclopedia')
    await processDictionaryReconcileJob(job.id)
  } finally {
    clearInterval(heartbeat)
    const {codexWorker}=await import('../server/services/codex-app-server')
    const {cliWorkers}=await import('../server/services/ai/cli-worker')
    codexWorker.close()
    cliWorkers.close()
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect())
