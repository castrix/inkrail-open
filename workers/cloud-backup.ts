import { runSetup } from '../server/services/cloud-backup'
import { cloudRemote, issueCode } from '../server/services/cloud-remote'
import { setupDb, taskControl, finishSetup, type BackupAction } from '../server/services/cloud-setup-state'

async function main() {
  const [provider, action, id, revision] = process.argv.slice(2)
  if ((provider !== 'r2' && provider !== 'baidu') || !id || !action) throw new Error('Invalid setup job')
  const db = setupDb()
  const task = taskControl(db, id)
  try {
    if (!db.prepare('SELECT 1 FROM tasks WHERE id=? AND provider=? AND action=? AND lease>?').get(id, provider, action, Date.now())) return
    await runSetup(db, await cloudRemote(provider), action as BackupAction, task, revision)
    finishSetup(db, id, 'ready')
  } catch (error) {
    const code = issueCode(error)
    finishSetup(db, id, code === 'paused' ? 'paused' : 'failed', code)
  } finally { task.close(); db.close() }
}
main().catch(() => { process.exitCode = 1 })
