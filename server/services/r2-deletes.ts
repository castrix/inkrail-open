import { randomUUID } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import prisma from '../lib/prisma'
import { r2Client, type R2Client, R2Error } from './r2-client'
import { r2ObjectKey } from './r2-key'
import { dataRoot } from './storage'
import { currentMount } from './cloud-setup-state'
import { r2Database, r2Issue } from './r2-state'
import { ensureR2DeleteQueue } from './r2-delete-queue'

type Item = { path: string; attempts: number; novelId: string | null; etag: string | null; bytes: string | null }
let active: Promise<void> | undefined
export function startR2Deletes() {
  if (!active) active = runR2Deletes().catch(e => console.warn('[r2 deletes]', r2Issue(e))).finally(() => { active = undefined })
  return active
}
// Share the upload lease: a PUT already in flight must finish before DELETE,
// and no upload can begin while this host is clearing a deletion batch.
export async function runR2Deletes(client?: R2Client) {
  if (currentMount()) return
  await ensureR2DeleteQueue(prisma)
  client ||= await r2Client()
  const target = client.identity
  const now = Date.now()
  const rows = await prisma.$queryRaw<Item[]>`SELECT d.path,d.attempts,p.novelId,p.etag,CAST(p.bytes AS TEXT) bytes FROM InkrailR2Deletion d LEFT JOIN InkrailR2DeleteProof p ON p.target=d.target AND p.path=d.path WHERE d.target=${target} AND d.next<=${now} ORDER BY d.next,d.path LIMIT 256`
  if (!rows.length) return
  const root = await realpath(dataRoot())
  if (!(await lstat(root)).isDirectory()) return
  const db = await r2Database()
  const owner = randomUUID()
  let claimed = false
  let stopped = false
  let heartbeat: ReturnType<typeof setInterval> | undefined
  try {
    db.prepare('INSERT OR IGNORE INTO sync(target) VALUES(?)').run(target)
    claimed = !!db.prepare("UPDATE sync SET owner=?,lease=?,phase='deleting',started=? WHERE target=? AND lease<=?").run(owner,now+120000,now,target,now).changes
    if (!claimed) return
    heartbeat = setInterval(() => {
      try { if (!db.prepare('UPDATE sync SET lease=? WHERE target=? AND owner=?').run(Date.now()+120000,target,owner).changes) stopped = true }
      catch { stopped = true }
    },1500)
    let i=0
    await Promise.all(Array.from({length:Math.min(rows.length,8)},async () => {
      while (!stopped && i<rows.length) {
        const { path,attempts,novelId,etag,bytes }=rows[i++]!
        try {
          const key=r2ObjectKey(path)
          const local=await lstat(resolve(root,path)).catch((error:NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error
            return null
          })
          if (stopped) return
          const relisted = novelId && (await prisma.libraryNovel.count({where:{novelId}})) > 0
          if (!local && !relisted) {
            try {
              if (etag) {
                const actual = await client!.head(key)
                if (actual.etag !== etag || actual.size !== Number(bytes)) throw new R2Error('integrity')
              }
              await client!.remove(key)
            }
            catch (error) { if (!(error instanceof R2Error && error.status===404)) throw error }
            db.prepare('DELETE FROM copies WHERE target=? AND path=?').run(target,path)
          }
          // If the file has been recreated, preserve it and its remote key.
          await prisma.$transaction(async tx => {
            await tx.$executeRaw`DELETE FROM InkrailR2DeleteProof WHERE target=${target} AND path=${path}`
            await tx.$executeRaw`DELETE FROM InkrailR2Deletion WHERE target=${target} AND path=${path}`
          })
        } catch (cause) {
          const issue=r2Issue(cause)
          const next=Date.now()+Math.min(3600000,30000*2**Math.min(7,Number(attempts)))
          await prisma.$executeRaw`UPDATE InkrailR2Deletion SET attempts=attempts+1,next=${next},issue=${issue} WHERE target=${target} AND path=${path}`
        }
      }
    }))
  } finally {
    clearInterval(heartbeat)
    try { if (claimed) db.prepare("UPDATE sync SET owner='',lease=0,phase='' WHERE target=? AND owner=?").run(target,owner) }
    finally { db.close() }
  }
}
