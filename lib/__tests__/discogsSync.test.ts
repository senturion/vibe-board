import { describe, expect, it, vi } from 'vitest'
import {
  artistName,
  fetchCollection,
  formatText,
  planSync,
  toColumns,
  type DiscogsCollectionItem,
} from '../discogsSync'

const NOW = new Date('2026-12-19T12:00:00Z')

function item(overrides: Partial<DiscogsCollectionItem> = {}, info: Partial<DiscogsCollectionItem['basic_information']> = {}): DiscogsCollectionItem {
  return {
    id: 22840,
    instance_id: 1001,
    folder_id: 5,
    rating: 0,
    date_added: '2026-12-13T18:05:58-08:00',
    basic_information: {
      id: 22840,
      title: 'Dummy',
      year: 1994,
      thumb: 'https://i.discogs.com/thumb.jpg',
      cover_image: 'https://i.discogs.com/cover.jpg',
      artists: [{ name: 'Portishead', join: '' }],
      labels: [{ name: 'Go! Beat', catno: '828 522-1' }, { name: 'Go! Beat', catno: '828 522-1' }],
      formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP', 'Album'] }],
      ...info,
    },
    ...overrides,
  }
}

const collection = {
  folders: new Map([[0, 'All'], [1, 'Uncategorized'], [5, 'Trip hop']]),
  fields: new Map([[1, 'Media Condition'], [2, 'Sleeve Condition'], [3, 'Notes'], [4, 'Where bought']]),
}

describe('toColumns', () => {
  it('maps a collection item', () => {
    expect(toColumns(item({
      rating: 4,
      notes: [
        { field_id: 1, value: 'Very Good Plus (VG+)' },
        { field_id: 3, value: 'Hype sticker' },
        { field_id: 4, value: 'Compact Music' },
      ],
    }), collection, NOW)).toEqual({
      discogs_instance_id: 1001,
      discogs_release_id: 22840,
      artist: 'Portishead',
      title: 'Dummy',
      label: 'Go! Beat',
      catalog_number: '828 522-1',
      format: 'LP, Album',
      released: 1994,
      folder: 'Trip hop',
      rating: 4,
      media_condition: 'Very Good Plus (VG+)',
      sleeve_condition: null,
      notes: 'Hype sticker',
      cover_url: 'https://i.discogs.com/cover.jpg',
      cover_thumb_url: 'https://i.discogs.com/thumb.jpg',
      cover_checked_at: NOW.toISOString(),
      added_at: '2026-12-14T02:05:58.000Z',
    })
  })

  it('treats Uncategorized, year 0, rating 0, catalogue "none" and spacer images as empty', () => {
    const c = toColumns(item({ folder_id: 1 }, {
      year: 0,
      labels: [{ name: 'Not On Label', catno: 'none' }],
      cover_image: 'https://st.discogs.com/images/spacer.gif',
      thumb: '',
    }), collection, NOW)
    expect(c.folder).toBeNull()
    expect(c.released).toBeNull()
    expect(c.rating).toBeNull()
    expect(c.catalog_number).toBeNull()
    expect(c.cover_url).toBeNull()
    expect(c.cover_thumb_url).toBeNull()
  })
})

describe('artistName', () => {
  it('joins artists the way Discogs does and drops disambiguation numbers', () => {
    expect(artistName([{ name: 'Prince (2)', join: 'And' }, { name: 'The Revolution' }])).toBe('Prince And The Revolution')
    expect(artistName([{ name: 'Jay-Z', join: ',' }, { name: 'Kanye West' }])).toBe('Jay-Z, Kanye West')
    expect(artistName([{ name: 'Simon', join: '&' }, { name: 'Garfunkel' }])).toBe('Simon & Garfunkel')
    expect(artistName([])).toBe('')
  })
})

describe('formatText', () => {
  it('lists descriptions and free text across formats, once each', () => {
    expect(formatText([
      { name: 'Vinyl', descriptions: ['LP', 'Album', 'Reissue'], text: '180g' },
      { name: 'Vinyl', descriptions: ['LP', 'Album'], text: 'Red' },
    ])).toBe('LP, Album, Reissue, 180g, Red')
    expect(formatText(undefined)).toBeNull()
  })
})

describe('planSync', () => {
  it('updates linked copies, links CSV imports by release, inserts the rest and removes what left', () => {
    const existing = [
      { id: 'linked', discogs_instance_id: 1, discogs_release_id: 100 },
      { id: 'gone', discogs_instance_id: 2, discogs_release_id: 200 },
      { id: 'csv-a', discogs_instance_id: null, discogs_release_id: 300 },
      { id: 'csv-b', discogs_instance_id: null, discogs_release_id: 300 },
      { id: 'csv-only', discogs_instance_id: null, discogs_release_id: 999 },
      { id: 'no-release', discogs_instance_id: null, discogs_release_id: null },
    ]
    const plan = planSync(existing, [
      { instanceId: 1, releaseId: 100 },
      { instanceId: 3, releaseId: 300 },
      { instanceId: 4, releaseId: 300 },
      { instanceId: 5, releaseId: 300 },
      { instanceId: 6, releaseId: 400 },
    ])
    expect(plan.update).toEqual([1])
    // Two copies of release 300 were imported: each links to one Discogs copy.
    expect(plan.adopt).toEqual([{ id: 'csv-a', instanceId: 3 }, { id: 'csv-b', instanceId: 4 }])
    expect(plan.insert).toEqual([5, 6])
    // Records that never came from Discogs are left alone.
    expect(plan.remove).toEqual(['gone'])
  })
})

describe('fetchCollection', () => {
  function fakeDiscogs(pages: DiscogsCollectionItem[][], items = pages.flat().length) {
    return vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
      if (url.endsWith('/oauth/identity')) return json({ username: 'crate digger' })
      if (url.endsWith('/collection/folders')) return json({ folders: [{ id: 0, name: 'All' }, { id: 5, name: 'Trip hop' }] })
      if (url.endsWith('/collection/fields')) return json({ fields: [{ id: 1, name: 'Media Condition' }] })
      const page = Number(new URL(url).searchParams.get('page'))
      return json({ pagination: { page, pages: pages.length, items }, releases: pages[page - 1] ?? [] })
    })
  }

  it('reads every page of the owner of the token', async () => {
    const fetchImpl = fakeDiscogs([[item({ instance_id: 1 }), item({ instance_id: 2 })], [item({ instance_id: 3 })]])
    const result = await fetchCollection('secret', fetchImpl as unknown as typeof fetch)
    expect(result.username).toBe('crate digger')
    expect(result.items.map(i => i.instance_id)).toEqual([1, 2, 3])
    expect(result.folders.get(5)).toBe('Trip hop')
    const urls = fetchImpl.mock.calls.map(c => c[0] as string)
    expect(urls.some(u => u.includes('/users/crate%20digger/collection/folders/0/releases?per_page=100&page=2'))).toBe(true)
  })

  it('fails rather than returning part of the collection', async () => {
    const fetchImpl = fakeDiscogs([[item({ instance_id: 1 })]], 2)
    await expect(fetchCollection('secret', fetchImpl as unknown as typeof fetch)).rejects.toThrow(/listed 2 records but returned 1/)
  })

  it('reports a refused token', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 401 }))
    await expect(fetchCollection('bad', fetchImpl as unknown as typeof fetch)).rejects.toThrow(/refused the token/)
  })
})
