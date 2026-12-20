import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkDatabase } from './database-check.mjs'

test('setup accepts Inkrail tables and leaves a shared database untouched', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkrail-schema-'))
  try {
    const path = join(dir, 'test.db')
    checkDatabase(path)
    const db = new DatabaseSync(path)
    db.exec('CREATE TABLE Library (id TEXT)')
    db.exec('CREATE TABLE InkrailR2Deletion (target TEXT, path TEXT, PRIMARY KEY (target, path))')
    db.exec('CREATE TABLE InkrailR2DeleteProof (target TEXT, path TEXT, PRIMARY KEY (target, path))')
    checkDatabase(path)
    db.exec("CREATE TABLE OtherApplication (id INTEGER); INSERT INTO OtherApplication VALUES (1)")
    db.close()
    const before = readFileSync(path)
    assert.throws(() => checkDatabase(path), /outside this Inkrail release/)
    assert.deepEqual(readFileSync(path), before)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
})
