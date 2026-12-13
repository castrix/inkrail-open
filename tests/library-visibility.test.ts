import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createEvent } from 'h3'
import { join } from 'node:path'
import { allListingScope, libraryVisibility, listingScope } from '../server/services/library-visibility'

function mockRequest(cookie: string) {
  const request = new IncomingMessage(new Socket())
  request.url = '/api/library?adultLibrary=1&adultPrivateLibrary=1&includeAdult=1'
  request.headers.cookie = cookie
  const response = new ServerResponse(request)
  return createEvent(request, response)
}
function settingsFromRequest(cookie: string) {
  const event = mockRequest(cookie)
  const response = event.node.res
  const preferences = libraryVisibility(event)
  expect(response.getHeader('Cache-Control')).toBe('private, no-store')
  return preferences
}

describe('adult listings', () => {
  let root: string
  let db: PrismaClient
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'inkrail-display-'))
    const file = join(root, 'sample.db')
    await writeFile(file, '')
    const datasourceUrl = 'file:' + file.replaceAll('\\', '/')
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], {
      env: { ...process.env, DATABASE_URL: datasourceUrl }, windowsHide: true
    })
    db = new PrismaClient({ datasourceUrl })
    await db.library.createMany({data: [
      { id: 'open', name: 'Open' }, { id: 'locked', name: 'Locked', isPrivate: true }
    ]})
    for (const [id, shelves] of Object.entries({
      a: ['open'], b: ['locked'], c: ['open','locked'], d: []
    })) {
      for (const rating of ['ADULT', 'SAFE']) {
        const key = id + rating
        await db.novel.create({ data: {
          id: key, titleOriginal: key, slug: key, sourceNovelId: key, sourceUrl: '', indexUrl: '',
          contentRating: rating, mediaType: rating === 'ADULT' ? 'MANGA' : 'NOVEL',
          libraryEntries: { create: shelves.map(libraryId => ({ libraryId })) }
        } })
      }
    }
  }, 30000)
  afterAll(async () => {
    await db?.$disconnect()
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('uses the one adult preference on every shelf, ignoring old tab and query flags', () => {
    expect(settingsFromRequest('')).toEqual({ adult: true })
    expect(settingsFromRequest('inkrail-adult-private-library=false')).toEqual({ adult: true })
    expect(settingsFromRequest('inkrail-adult-library=false')).toEqual({ adult: false })
    expect(settingsFromRequest('inkrail-adult-library=yes')).toEqual({ adult: false })
  })
  for (const enabled of [false,true]) for (const showTabs of [false,true]) {
    it('adult ' + enabled + ', show private tabs ' + showTabs + ' filters listings before paging', async () => {
      const settings = settingsFromRequest('inkrail-adult-library=' + enabled + '; inkrail-private-tabs=' + showTabs)
      const titles = async (scope: { libraryId?: string, includePrivate?: boolean } = {}) =>
        (await db.novel.findMany({ where: listingScope(settings, scope), select: { id: true } })).map(x => x.id).sort()
      expect(await titles()).toEqual(enabled ? ['aADULT', 'aSAFE'] : ['aSAFE'])
      expect(await titles({libraryId:'open'})).toEqual(enabled ? ['aADULT','aSAFE','cADULT','cSAFE'] : ['aSAFE','cSAFE'])
      expect(await titles({libraryId:'locked'})).toEqual(enabled ? ['bADULT','bSAFE','cADULT','cSAFE'] : ['bSAFE','cSAFE'])
      expect(await titles({includePrivate:true})).toEqual([
        'aSAFE','bSAFE','cSAFE', ...(enabled ? ['aADULT','bADULT','cADULT'] : [])
      ].sort())
      expect(await titles({libraryId:'missing'})).toEqual([])
      for (const adult of [false,true]) for (const includePrivate of [false,true]) {
        const event = mockRequest('inkrail-all-adult=' + adult + '; inkrail-all-private=' + includePrivate + '; inkrail-private-tabs=' + showTabs)
        const where = allListingScope(event, settings)
        const results = (await db.novel.findMany({ where, select: {id:true} })).map(x=>x.id).sort()
        expect(results).toEqual([
          'aSAFE', ...(adult && enabled ? ['aADULT'] : []),
          ...(includePrivate ? ['bSAFE','cSAFE'] : []),
          ...(adult && includePrivate && enabled ? ['bADULT','cADULT'] : [])
        ].sort())
      }
      const defaultAll = await db.novel.findMany({where:allListingScope(mockRequest(''), settings),select:{id:true}})
      expect(defaultAll).toEqual([{id:'aSAFE'}])
    })
  }
})
