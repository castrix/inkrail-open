import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createError } from 'h3'
import { dataRoot } from '../storage'
import { nativeClient, clientProvider } from '../../../shared/utils/ai-agents'
import { workerJobTypes } from '../../../shared/utils/download-workers'
import { agentProviders, type AgentActivity, type AgentHold, type AgentModel, type AgentProvider, type AgentTask, type ApiProvider, type ProviderId } from '../../../shared/utils/ai-agents'

export type Profile = Pick<AgentProvider, 'id' | 'enabled' | 'model' | 'imageModel' | 'cost' | 'method'> & {
  version: string, secret?: string, structured?: boolean
}
type Plan = { revision: number, providers: Profile[] }
export type Route = Profile & Pick<AgentProvider, 'holds'>

function defaults(): Plan {
  return {
    revision: 0,
    providers: agentProviders.map(id => ({
      id, enabled: id === 'codex', model: '', imageModel: id === 'codex' ? 'codex-default' : '',
      version: id, cost: 'account'
    }))
  }
}

function database() {
  const directory = resolve(dataRoot(), 'settings')
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(resolve(directory, 'ai-agents.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000')
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
    if (!version) {
      db.exec('CREATE TABLE IF NOT EXISTS plan(id INTEGER PRIMARY KEY, body TEXT NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS hold(version TEXT, task TEXT, issue TEXT, until INTEGER, PRIMARY KEY(version, task));' +
        'CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, provider TEXT, task TEXT, model TEXT, issue TEXT, at INTEGER);' +
        'PRAGMA user_version=1')
    }
    if (version < 2) {
      // Keep the existing 40-event history cap. Longer-lived counts contain no model or error details.
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS usage_minute (
          minute INTEGER, provider TEXT, attempts INTEGER, failed INTEGER, art INTEGER, last INTEGER,
          PRIMARY KEY(minute,provider)
        );
        INSERT OR IGNORE INTO usage_minute
          SELECT at / 60000, provider, count(*), count(issue), sum(task='image'), max(at)
          FROM activity GROUP BY at / 60000, provider;
        PRAGMA user_version=2;
        COMMIT;`)
    }
    // Separate table keeps the old worker's usage_minute inserts valid on rollback.
    if (version < 3) db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS token_minute (
        minute INTEGER, provider TEXT, tokens INTEGER, measured INTEGER,
        PRIMARY KEY(minute,provider)
      );
      PRAGMA user_version=3;
      COMMIT;`)
    return db
  } catch (error) { db.close(); throw error }
}

function transaction<T>(run: (db: DatabaseSync) => T) {
  const db = database()
  try {
    db.exec('BEGIN IMMEDIATE')
    const result = run(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() } // closing also rolls back a failed write
}

function readPlan(db: DatabaseSync): Plan {
  const row = db.prepare('SELECT body FROM plan WHERE id=1').get()
  return row ? JSON.parse(String(row.body)) : defaults()
}

export function routerState(history = false): { revision: number, providers: Route[], recent: AgentActivity[] } {
  // The original CLI-only installation needs no settings file or migration.
  const db = existsSync(resolve(dataRoot(), 'settings', 'ai-agents.sqlite')) ? database() : null
  try {
    const plan = db ? readPlan(db) : defaults()
    const providers: Route[] = plan.providers.map(profile => ({ ...profile, holds: {} }))
    const holds = db?.prepare('SELECT * FROM hold WHERE until>?').all(Date.now()) || []
    for (const row of holds) {
      const profile = providers.find(p => p.version === row.version)
      if (profile) profile.holds[row.task as AgentTask] = { until: Number(row.until), issue: row.issue as AgentHold['issue'] }
    }
    const recent = history && db ? db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 8').all() as AgentActivity[] : []
    return { revision: plan.revision, providers, recent }
  } finally { db?.close() }
}

export function configured(route: Profile) {
  if (nativeClient(route.method)) return clientProvider[route.method] === route.id && !!route.model && !route.secret && !route.imageModel
  return route.id === 'codex' || !!(route.model && (route.secret || (route.id === 'opencode' && route.method === 'free')))
}

export function workerUsage() {
  const totals = agentProviders.map(provider => ({
    provider, attempts:0, failed:0, art:0, last:null as number | null,
    tokens:null as number | null, measured:0, hourly:Array<number>(24).fill(0)
  }))
  if (!existsSync(resolve(dataRoot(), 'settings', 'ai-agents.sqlite'))) return totals
  const db = database()
  try {
    const now = Math.floor(Date.now()/60000)
    const rows = db.prepare(`SELECT u.provider, CAST((? - u.minute)/60 AS INTEGER) AS age, SUM(attempts) AS attempts,
      SUM(failed) AS failed, SUM(art) AS art, MAX(last) AS last, SUM(tokens) AS tokens, SUM(measured) AS measured
      FROM usage_minute u LEFT JOIN token_minute USING(minute,provider)
      WHERE u.minute > ? AND u.minute <= ? GROUP BY u.provider, age`).all(now,now-1440,now)
    for (const row of rows) {
      const total = totals.find(t => t.provider === row.provider)
      if (!total) continue
      total.hourly[23-Number(row.age)] = Number(row.attempts)
      total.attempts += Number(row.attempts)
      total.failed += Number(row.failed)
      total.art += Number(row.art)
      total.last = Math.max(total.last ?? 0,Number(row.last))
      if (row.tokens !== null) {
        total.tokens = (total.tokens ?? 0) + Number(row.tokens)
        total.measured += Number(row.measured)
      }
    }
    return totals
  } finally { db.close() }
}

export function available(route: Route, task: AgentTask) {
  return route.enabled && configured(route) &&
    (task === 'text' || !!route.imageModel) && !route.holds[task]
}

export function blockedAgentJobs() {
  const { providers } = routerState()
  const blocked: string[] = []
  if (!providers.some(p => available(p, 'text'))) blocked.push(...workerJobTypes('translation')!, 'DETECT_CHARACTER_SKINS')
  if (!providers.some(p => available(p, 'image'))) blocked.push('GENERATE_CHARACTER_IMAGE')
  return blocked
}

export function hostKey() {
  const secret = process.env.INKRAIL_AI_SECRET || process.env.OWNER_SESSION_SECRET || ''
  if (secret.length < 32) throw createError({ statusCode: 503, statusMessage: 'Set a stable 32-character INKRAIL_AI_SECRET or OWNER_SESSION_SECRET on the host.' })
  return Buffer.from(hkdfSync('sha256', secret, 'inkrail', 'ai-provider-keys-v1', 32))
}

function seal(id: ApiProvider, key: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', hostKey(), iv)
  cipher.setAAD(Buffer.from(id))
  return Buffer.concat([iv, cipher.update(key, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')
}

export function providerKey(profile: Profile) {
  if (!profile.secret) return ''
  const bytes = Buffer.from(profile.secret, 'base64')
  try {
    const decipher = createDecipheriv('aes-256-gcm', hostKey(), bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(profile.id))
    decipher.setAuthTag(bytes.subarray(-16))
    return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8')
  } catch {
    throw createError({ statusCode: 409, statusMessage: 'The host cannot read this key. Reconnect the provider with a new key.' })
  }
}

export function updatePlan(revision: number, edit: (providers: Profile[]) => void) {
  transaction(db => {
    const plan = readPlan(db)
    if (revision !== plan.revision) throw createError({ statusCode: 409, statusMessage: 'Settings changed elsewhere. Refresh and try again.' })
    edit(plan.providers)
    plan.revision++
    db.prepare('INSERT OR REPLACE INTO plan VALUES(1,?)').run(JSON.stringify(plan))
    db.prepare('DELETE FROM hold WHERE version NOT IN (' + plan.providers.map(() => '?').join(',') + ')').run(...plan.providers.map(p => p.version))
  })
}

export function saveProvider(revision: number, id: ProviderId, model: AgentModel, imageModel: string, key: string,
  method: Profile['method'] = id === 'codex' ? 'cli' : 'key') {
  if (method === 'free' && (id !== 'opencode' || model.cost !== 'free' || imageModel || key)) throw new Error('Invalid free route')
  if (nativeClient(method) && (clientProvider[method] !== id || key || imageModel)) throw new Error('Invalid CLI route')
  const secret = id === 'codex' || method === 'free' || nativeClient(method) ? undefined : seal(id, key)
  updatePlan(revision, providers => {
    const profile = providers.find(p => p.id === id)!
    if (!configured(profile)) {
      // Adding an account must not put it ahead of an existing primary.
      providers.splice(providers.indexOf(profile), 1)
      providers.push(profile)
      profile.enabled = true
    }
    Object.assign(profile, { version: randomUUID(), model: model.id, cost: model.cost, structured: model.structured, imageModel, secret, method })
  })
}

// All workers see these holds. A late failure from a replaced key cannot put
// the new connection on hold. A concurrent success cannot shorten Retry-After.
export function recordAttempt(route: Route, task: AgentTask, model: string, issue: AgentActivity['issue'], delay = 0, tokens?: number) {
  transaction(db => {
    if (!readPlan(db).providers.some(p => p.version === route.version)) return
    const now = Date.now()
    if (issue && delay > 0) {
      const tasks = issue === 'auth' || issue === 'quota' ? ['text', 'image'] : [task]
      for (const kind of tasks) db.prepare('INSERT INTO hold VALUES(?,?,?,?) ON CONFLICT(version,task) DO UPDATE SET ' +
        'issue=excluded.issue, until=excluded.until WHERE excluded.until > hold.until')
        .run(route.version, kind, issue, now + delay)
    }
    db.prepare('INSERT INTO activity(provider,task,model,issue,at) VALUES(?,?,?,?,?)').run(route.id, task, model, issue, now)
    const minute = Math.floor(now / 60000)
    db.prepare(`INSERT INTO usage_minute VALUES(?,?,1,?,?,?)
      ON CONFLICT(minute,provider) DO UPDATE SET attempts=attempts+1, failed=failed+excluded.failed,
        art=art+excluded.art, last=excluded.last`).run(minute, route.id, issue ? 1 : 0, task === 'image' ? 1 : 0, now)
    db.prepare('DELETE FROM usage_minute WHERE minute <= ?').run(minute - 1440)
    if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0 && tokens < 1_000_000_000) {
      db.prepare(`INSERT INTO token_minute VALUES(?,?,?,1) ON CONFLICT(minute,provider) DO UPDATE
        SET tokens=tokens+excluded.tokens, measured=measured+1`).run(minute,route.id,tokens)
    }
    db.prepare('DELETE FROM token_minute WHERE minute <= ?').run(minute - 1440)
    db.exec('DELETE FROM activity WHERE id <= (SELECT max(id)-40 FROM activity)')
  })
}
