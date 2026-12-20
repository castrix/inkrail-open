import type { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { noBinCopy, verifiedBinRows, type BinClient } from './r2-bin-availability'

type DB = Prisma.TransactionClient
export const R2_DELETE_GRACE_MS = 3 * 24 * 60 * 60_000

// Store the exact requested paths in the same SQLite transaction as the
// download records. Rollback must never leave an authorized remote deletion.
export async function ensureR2DeleteQueue(db: DB) {
  await db.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS InkrailR2DeleteProof (target TEXT NOT NULL, path TEXT NOT NULL, novelId TEXT NOT NULL, etag TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(target,path)) WITHOUT ROWID")
  await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS InkrailR2Deletion (target TEXT NOT NULL, path TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT \'\', PRIMARY KEY(target,path)) WITHOUT ROWID')
}
export async function enqueueR2Deletes(db: DB, target: string, paths: string[]) {
  if (!paths.length) return
  await ensureR2DeleteQueue(db)
  const next = Date.now() + R2_DELETE_GRACE_MS
  for (const path of paths) {
    await db.$executeRaw`DELETE FROM InkrailR2DeleteProof WHERE target=${target} AND path=${path}`
    await db.$executeRaw`INSERT INTO InkrailR2Deletion (target,path,next) VALUES (${target},${path},${next}) ON CONFLICT(target,path) DO UPDATE SET attempts=0,next=excluded.next,issue=''`
  }
}
export async function r2DeletionStatus(target: string) {
  try {
    const [row] = await prisma.$queryRaw<{pending:number|bigint;failed:number|bigint;issue:string|null;next:string|null}[]>`SELECT CAST(MIN(next) AS TEXT) next, COUNT(*) pending, COALESCE(SUM(attempts>0),0) failed, MAX(NULLIF(issue,'')) issue FROM InkrailR2Deletion WHERE target=${target}`
    return { deletionPending: Number(row?.pending || 0), deletionFailed: Number(row?.failed || 0), deletionError: row?.issue || '', deletionNext: Number(row?.next || 0) }
  } catch {
    return { deletionPending: 0, deletionFailed: 0, deletionError: '', deletionNext: 0 }
  }
}


type Pending = { path:string; next:string; issue:string }
export async function recentlyDeletedR2(client:BinClient, offset:number) {
  await ensureR2DeleteQueue(prisma)
  const pending = await prisma.$queryRaw<Pending[]>`SELECT path,CAST(next AS TEXT) next,issue FROM InkrailR2Deletion WHERE target=${client.identity} ORDER BY path`
  const rows = await verifiedBinRows(client, pending)
  rows.sort((a,b) => Number(a.next) - Number(b.next))
  return { offset, total:rows.length, unavailable:pending.length - rows.length, items: rows.slice(offset, offset + 25).map(r => ({
    id: Buffer.from(r.path).toString('base64url'), label: r.path.split('/').slice(1).join('/'),
    deleteAt:Number(r.next), canKeep:Number(r.next)>Date.now(), canPurge:Number(r.next)>Date.now(), canOpen:true, issue:r.issue
  })) }
}
export async function keepRecentlyDeletedR2(target:string,id:string,deleteAt?:number) {
  const path=Buffer.from(id,'base64url').toString('utf8')
  if(Buffer.from(path).toString('base64url')!==id) return false
  await ensureR2DeleteQueue(prisma)
  return prisma.$transaction(async tx => {
    if (!await tx.$executeRaw`DELETE FROM InkrailR2Deletion WHERE target=${target} AND path=${path}
      AND next>${Date.now()} AND next=COALESCE(${deleteAt ?? null},next)`) return false
    await tx.$executeRaw`DELETE FROM InkrailR2DeleteProof WHERE target=${target} AND path=${path}`
    return true
  })
}


function binPath(id:string) {
  const path=Buffer.from(id,'base64url').toString('utf8')
  if(!path || Buffer.from(path).toString('base64url')!==id) return null
  return path
}
export async function pendingR2BinPath(target:string,id:string) {
  const path=binPath(id)
  if(!path) return null
  await ensureR2DeleteQueue(prisma)
  const [row]=await prisma.$queryRaw<{path:string}[]>`SELECT path FROM InkrailR2Deletion WHERE target=${target} AND path=${path}`
  return row?.path||null
}
export async function expediteR2BinDelete(target:string,id:string,deleteAt?:number) {
  const path=binPath(id)
  if(!path) return false
  await ensureR2DeleteQueue(prisma)
  const now=Date.now()
  return !!await prisma.$executeRaw`UPDATE InkrailR2Deletion SET next=${now},issue='' WHERE target=${target} AND path=${path}
    AND next>${now} AND next=COALESCE(${deleteAt ?? null},next)`
}
export async function requireBinCopy(client: BinClient, id: string) {
  const path = await pendingR2BinPath(client.identity, id)
  if (!path) return false
  return (await verifiedBinRows(client, [{ path, next: '' }], true)).length === 1
}

export async function r2BinReader(client:BinClient,id:string,offset:number) {
  const path=await pendingR2BinPath(client.identity,id)
  if(!path) return null
  const folder=path.startsWith('library/') ? path.split('/').slice(0,2).join('/')+'/' : null
  const pending = folder ? await prisma.$queryRaw<Pending[]>`SELECT path,CAST(next AS TEXT) next,issue FROM InkrailR2Deletion WHERE target=${client.identity} AND substr(path,1,${Array.from(folder).length})=${folder} ORDER BY path` : [{ path, next:'', issue:'' }]
  const rows = await verifiedBinRows(client, pending, true)
  if (!rows.some(row => row.path === path)) throw noBinCopy()
  if(!folder) return { title:path.split('/').at(-1),items:[{id,path}],total:1,offset:0 }
  return {title:folder.split('/')[1],total:rows.length,offset,items:rows.slice(offset,offset+60).map(r=>({id:Buffer.from(r.path).toString('base64url'),path:r.path}))}
}
