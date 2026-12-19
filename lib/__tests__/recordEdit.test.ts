import { describe, expect, it, vi } from 'vitest'
import {
  changedColumns,
  editOptions,
  planDiscogsWrite,
  recordEditSchema,
  saveToDiscogs,
  splitDiscogsColumns,
  type DiscogsEditContext,
} from '../recordEdit'
import type { Database } from '../supabase/types'

type RecordRow = Database['public']['Tables']['records']['Row']

const CONDITIONS = ['Mint (M)', 'Near Mint (NM or M-)', 'Very Good Plus (VG+)', 'Very Good (VG)']

const ctx: DiscogsEditContext = {
  username: 'crate digger',
  folders: [{ id: 0, name: 'All' }, { id: 1, name: 'Uncategorized' }, { id: 7, name: 'Trip hop' }, { id: 5, name: 'Rock' }],
  fields: [
    { id: 1, name: 'Media Condition', type: 'dropdown', options: CONDITIONS },
    { id: 2, name: 'Sleeve Condition', type: 'dropdown', options: [...CONDITIONS, 'Generic'] },
    { id: 3, name: 'Notes', type: 'textarea' },
  ],
}

function row(overrides: Partial<RecordRow> = {}): RecordRow {
  return {
    id: 'r1', user_id: 'u1', artist: 'Portishead', title: 'Dummy', label: 'Go! Beat', catalog_number: '828 522-1',
    format: 'LP, Album', released: 1994, folder: 'Trip hop', discogs_release_id: 22840, discogs_instance_id: 1001,
    media_condition: null, sleeve_condition: null, notes: null, rating: null, purchase_price: null,
    purchase_currency: null, cover_url: null, cover_thumb_url: null, cover_checked_at: null,
    added_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

describe('recordEditSchema', () => {
  it('trims text, turns blanks into null and 0 ratings into null', () => {
    const edit = recordEditSchema.parse({ notes: '  ', label: ' Warp ', rating: 0, purchaseCurrency: 'cad' })
    expect(edit).toEqual({ notes: null, label: 'Warp', rating: null, purchaseCurrency: 'CAD' })
  })

  it('rejects unknown fields, empty titles and bad ratings', () => {
    expect(recordEditSchema.safeParse({ user_id: 'someone' }).success).toBe(false)
    expect(recordEditSchema.safeParse({ title: '  ' }).success).toBe(false)
    expect(recordEditSchema.safeParse({ rating: 6 }).success).toBe(false)
    expect(recordEditSchema.safeParse({ released: 1994.5 }).success).toBe(false)
  })
})

describe('changedColumns / splitDiscogsColumns', () => {
  it('keeps only values that differ, as column names', () => {
    const edit = recordEditSchema.parse({ folder: 'Trip hop', rating: 4, purchasePrice: 32.5, notes: null })
    expect(changedColumns(edit, row())).toEqual({ rating: 4, purchase_price: 32.5 })
  })

  it('separates what Discogs keeps from what stays here', () => {
    expect(splitDiscogsColumns({ rating: 4, purchase_price: 32.5, media_condition: 'Mint (M)' })).toEqual({
      discogs: { rating: 4, media_condition: 'Mint (M)' },
      local: { purchase_price: 32.5 },
    })
  })
})

describe('editOptions', () => {
  it('lists real folders and the dropdown choices', () => {
    expect(editOptions(ctx)).toEqual({
      folders: ['Rock', 'Trip hop'],
      mediaConditions: CONDITIONS,
      sleeveConditions: [...CONDITIONS, 'Generic'],
    })
  })

  it('gives null where a condition field is free text or missing', () => {
    const plain = { ...ctx, fields: [{ id: 1, name: 'Media Condition', type: 'textarea' }] }
    expect(editOptions(plain)).toMatchObject({ mediaConditions: null, sleeveConditions: null })
  })
})

describe('planDiscogsWrite', () => {
  it('maps folders by name, and no folder to Uncategorized', () => {
    expect(planDiscogsWrite(ctx, { folder: 'rock', rating: null }).instance).toEqual({ folder_id: 5, rating: 0 })
    expect(planDiscogsWrite(ctx, { folder: null }).instance).toEqual({ folder_id: 1 })
  })

  it('writes fields by id, clearing with an empty value', () => {
    expect(planDiscogsWrite(ctx, { media_condition: 'Mint (M)', notes: null }).fieldWrites).toEqual([
      { column: 'media_condition', fieldId: 1, value: 'Mint (M)' },
      { column: 'notes', fieldId: 3, value: '' },
    ])
  })

  it('refuses what Discogs would not take', () => {
    expect(() => planDiscogsWrite(ctx, { folder: 'Jazz' })).toThrow(/no folder named "Jazz"/)
    expect(() => planDiscogsWrite(ctx, { media_condition: 'Pretty good' })).toThrow(/not one of the Media Condition choices/)
    expect(() => planDiscogsWrite({ ...ctx, fields: [] }, { notes: 'x' })).toThrow(/no "Notes" field/)
  })
})

describe('saveToDiscogs', () => {
  function fakeDiscogs(opts: { failField?: number; instances?: { instance_id: number; folder_id: number }[] } = {}) {
    return vi.fn(async (url: string, init?: RequestInit) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
      if (url.endsWith('/oauth/identity')) return json({ username: ctx.username })
      if (url.endsWith('/collection/folders')) return json({ folders: ctx.folders })
      if (url.endsWith('/collection/fields')) return json({ fields: ctx.fields })
      if (url.includes('/collection/releases/')) return json({ releases: opts.instances ?? [{ instance_id: 1001, folder_id: 7 }] })
      if (init?.method === 'POST') {
        if (opts.failField !== undefined && url.endsWith(`/fields/${opts.failField}`)) {
          return new Response(JSON.stringify({ message: 'Invalid value' }), { status: 422 })
        }
        return new Response(null, { status: 204 })
      }
      return new Response('{}', { status: 404 })
    })
  }

  const posts = (f: ReturnType<typeof fakeDiscogs>) =>
    f.mock.calls.filter(c => c[1]?.method === 'POST').map(c => [c[0], JSON.parse(c[1]!.body as string)])

  it('writes fields, then rating and folder, at the copy’s current folder', async () => {
    const fetchImpl = fakeDiscogs()
    const result = await saveToDiscogs({
      token: 't', releaseId: 22840, instanceId: 1001, fetchImpl: fetchImpl as unknown as typeof fetch,
      columns: { media_condition: 'Mint (M)', rating: 5, folder: 'Rock' },
    })
    const base = 'https://api.discogs.com/users/crate%20digger/collection/folders/7/releases/22840/instances/1001'
    expect(posts(fetchImpl)).toEqual([
      [`${base}/fields/1`, { value: 'Mint (M)' }],
      [base, { rating: 5, folder_id: 5 }],
    ])
    expect(result).toEqual({ applied: { media_condition: 'Mint (M)', rating: 5, folder: 'Rock' } })
  })

  it('reports what was saved when Discogs refuses part of it', async () => {
    const fetchImpl = fakeDiscogs({ failField: 2 })
    const result = await saveToDiscogs({
      token: 't', releaseId: 22840, instanceId: 1001, fetchImpl: fetchImpl as unknown as typeof fetch,
      columns: { media_condition: 'Mint (M)', sleeve_condition: 'Generic', rating: 3 },
    })
    expect(result.applied).toEqual({ media_condition: 'Mint (M)' })
    expect(result.error?.message).toMatch(/422.*Invalid value/)
    expect(posts(fetchImpl)).toHaveLength(2)
  })

  it('writes nothing if the copy has left the collection', async () => {
    const fetchImpl = fakeDiscogs({ instances: [{ instance_id: 999, folder_id: 1 }] })
    await expect(saveToDiscogs({
      token: 't', releaseId: 22840, instanceId: 1001, fetchImpl: fetchImpl as unknown as typeof fetch,
      columns: { rating: 3 },
    })).rejects.toThrow(/no longer in your Discogs collection/)
    expect(posts(fetchImpl)).toHaveLength(0)
  })

  it('writes nothing if the edit does not fit the account', async () => {
    const fetchImpl = fakeDiscogs()
    await expect(saveToDiscogs({
      token: 't', releaseId: 22840, instanceId: 1001, fetchImpl: fetchImpl as unknown as typeof fetch,
      columns: { rating: 3, folder: 'Jazz' },
    })).rejects.toThrow(/no folder named/)
    expect(posts(fetchImpl)).toHaveLength(0)
  })
})
