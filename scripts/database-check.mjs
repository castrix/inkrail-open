import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync, statSync } from 'node:fs'

export function checkDatabase(path) {
  if (!existsSync(path) || !statSync(path).size) return
  const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8')
  const tables = new Set([...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map(match => match[1]))
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
    if (rows.some(({name}) => !tables.has(name) && !name.startsWith('sqlite_') && name !== '_prisma_migrations')) {
      throw new Error('The database contains tables outside this Inkrail release. Setup stopped before changing it. Back up the installation and choose a dedicated Inkrail database.')
    }
  } finally { db.close() }
}
