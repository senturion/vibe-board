import { describe, it, expect } from 'vitest'
import { searchRecordsTool } from '../../tools/records'

const OWNER = '00000000-0000-0000-0000-000000000001'

function row(overrides: Record<string, unknown>) {
  return {
    id: Math.random().toString(36),
    user_id: OWNER,
    artist: 'A',
    title: 'T',
    label: null,
    catalog_number: null,
    format: null,
    released: null,
    folder: null,
    discogs_release_id: null,
    discogs_instance_id: null,
    media_condition: null,
    sleeve_condition: null,
    notes: null,
    rating: null,
    purchase_price: null,
    purchase_currency: null,
    cover_url: null,
    cover_thumb_url: null,
    cover_checked_at: null,
    added_at: '2026-12-18T16:00:00Z',
    created_at: '2026-12-18T16:00:00Z',
    updated_at: '2026-12-18T16:00:00Z',
    ...overrides,
  }
}

const ROWS = [
  row({ artist: 'Beastie Boys', title: 'Hello Nasty', released: 2009, format: 'LP, Album, RE, RM, 180 Gram', discogs_release_id: 2072731 }),
  row({ artist: 'Beastie Boys', title: 'The Mix-Up', released: 2007, format: 'LP, Album' }),
  row({ artist: 'Portishead', title: 'Dummy', released: 1994, folder: 'Trip hop', rating: 5, media_condition: 'Very Good Plus (VG+)' }),
  row({ artist: 'The Doors', title: 'The Doors', released: 2009, folder: 'Rock' }),
]

function fakeClient(rows: unknown[]) {
  const calls: { method: string; args: unknown[] }[] = []
  const chain: Record<string, (...a: unknown[]) => unknown> = {}
  for (const m of ['select', 'eq', 'order']) {
    chain[m] = (...a: unknown[]) => {
      calls.push({ method: m, args: a })
      return chain
    }
  }
  chain.range = (...a: unknown[]) => {
    calls.push({ method: 'range', args: a })
    const [from, to] = a as [number, number]
    return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
  }
  const client = { from: (table: string) => { calls.push({ method: 'from', args: [table] }); return chain } }
  return { client, calls }
}

async function run(args: Record<string, unknown>, rows = ROWS) {
  const { client, calls } = fakeClient(rows)
  const result = await searchRecordsTool(args, {
    getClient: () => client as never,
    ownerId: () => OWNER,
  })
  return { body: JSON.parse(result.content[0].text), calls }
}

describe('search_records', () => {
  it('reads only the owner’s records', async () => {
    const { calls } = await run({})
    expect(calls).toContainEqual({ method: 'from', args: ['records'] })
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', OWNER] })
  })

  it('lists everything sorted by artist, ignoring "The", with folder counts', async () => {
    const { body } = await run({})
    expect(body.collection_size).toBe(4)
    expect(body.matches).toBe(4)
    expect(body.folders).toEqual({ Rock: 1, 'Trip hop': 1, Uncategorized: 2 })
    expect(body.records.map((r: { title: string }) => r.title)).toEqual(['The Mix-Up', 'Hello Nasty', 'The Doors', 'Dummy'])
  })

  it('needs every word of the query to match', async () => {
    const { body } = await run({ query: 'beastie 180' })
    expect(body.matches).toBe(1)
    expect(body.records[0]).toMatchObject({
      artist: 'Beastie Boys',
      title: 'Hello Nasty',
      year: 2009,
      folder: 'Uncategorized',
      discogs_url: 'https://www.discogs.com/release/2072731',
    })
  })

  it('filters by folder, case-insensitively, with Uncategorized for none', async () => {
    expect((await run({ folder: 'trip HOP' })).body.records).toEqual([
      expect.objectContaining({ title: 'Dummy', rating: 5, media_condition: 'Very Good Plus (VG+)' }),
    ])
    expect((await run({ folder: 'Uncategorized' })).body.matches).toBe(2)
  })

  it('applies the limit but reports every match', async () => {
    const { body } = await run({ limit: 1, sort: 'released' })
    expect(body).toMatchObject({ matches: 4, returned: 1 })
    expect(body.records[0].title).toBe('Dummy')
  })

  it('reads past the first 1000 rows', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => row({ title: `T${i}` }))
    const { body, calls } = await run({ limit: 1 }, many)
    expect(body.collection_size).toBe(1001)
    expect(calls.filter(c => c.method === 'range')).toHaveLength(2)
  })
})
