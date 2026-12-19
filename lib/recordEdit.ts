/**
 * Editing a record. A record synced from Discogs is edited on Discogs first
 * (rating, folder, conditions, notes) and then here, so the next sync keeps
 * the change. Its release details (artist, title, label...) come from the
 * Discogs release and cannot be changed here. Purchase price exists only
 * here. Records that never came from Discogs can be edited in full.
 */
import { z } from 'zod'
import type { Database } from '@/lib/supabase/types'
import type { RecordEditOptions } from '@/lib/types'
import { DiscogsError, discogsGet, discogsPost } from '@/lib/discogsSync'

type RecordUpdate = Database['public']['Tables']['records']['Update']
type RecordRow = Database['public']['Tables']['records']['Row']

/** Text that may be cleared: trimmed, and blank becomes null. */
const clearableText = (max: number) =>
  z.string().max(max).nullable().optional().transform(v => (v === undefined ? undefined : v?.trim() || null))

export const recordEditSchema = z.strictObject({
  artist: z.string().trim().min(1, 'Artist cannot be empty.').max(500).optional(),
  title: z.string().trim().min(1, 'Title cannot be empty.').max(500).optional(),
  label: clearableText(500),
  catalogNumber: clearableText(200),
  format: clearableText(200),
  released: z.number().int().min(1877).max(2100).nullable().optional(),
  folder: clearableText(200),
  // 0 clears the rating, as on Discogs.
  rating: z.number().int().min(0).max(5).nullable().optional().transform(v => (v === undefined ? undefined : v || null)),
  mediaCondition: clearableText(100),
  sleeveCondition: clearableText(100),
  notes: clearableText(5000),
  purchasePrice: z.number().min(0).max(99_999_999).nullable().optional(),
  purchaseCurrency: clearableText(10).transform(v => (typeof v === 'string' ? v.toUpperCase() : v)),
})

export type ParsedRecordEdit = z.output<typeof recordEditSchema>

/** Fields that describe the release itself; Discogs owns them for synced records. */
export const RELEASE_FIELDS = ['artist', 'title', 'label', 'catalogNumber', 'format', 'released'] as const

const COLUMN: Record<keyof ParsedRecordEdit, keyof RecordUpdate> = {
  artist: 'artist',
  title: 'title',
  label: 'label',
  catalogNumber: 'catalog_number',
  format: 'format',
  released: 'released',
  folder: 'folder',
  rating: 'rating',
  mediaCondition: 'media_condition',
  sleeveCondition: 'sleeve_condition',
  notes: 'notes',
  purchasePrice: 'purchase_price',
  purchaseCurrency: 'purchase_currency',
}

/** The columns an edit sets, leaving out values the row already has. */
export function changedColumns(edit: ParsedRecordEdit, row: RecordRow): RecordUpdate {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(edit) as [keyof ParsedRecordEdit, unknown][]) {
    if (value === undefined) continue
    const column = COLUMN[key]
    if (row[column as keyof RecordRow] !== value) out[column] = value
  }
  return out as RecordUpdate
}

/** Columns kept on Discogs for a synced record. */
export type DiscogsColumns = Pick<RecordUpdate, 'rating' | 'folder' | 'media_condition' | 'sleeve_condition' | 'notes'>
const DISCOGS_COLUMNS = ['rating', 'folder', 'media_condition', 'sleeve_condition', 'notes'] as const

export function splitDiscogsColumns(update: RecordUpdate): { discogs: DiscogsColumns; local: RecordUpdate } {
  const discogs: Record<string, unknown> = {}
  const local: Record<string, unknown> = { ...update }
  for (const c of DISCOGS_COLUMNS) {
    if (c in local) {
      discogs[c] = local[c]
      delete local[c]
    }
  }
  return { discogs: discogs as DiscogsColumns, local: local as RecordUpdate }
}

// --- Discogs ---

interface DiscogsField {
  id: number
  name: string
  type?: string
  options?: string[]
}

export interface DiscogsEditContext {
  username: string
  folders: { id: number; name: string }[]
  fields: DiscogsField[]
}

export async function fetchEditContext(token: string, fetchImpl: typeof fetch = fetch): Promise<DiscogsEditContext> {
  const { username } = await discogsGet<{ username: string }>('/oauth/identity', token, fetchImpl)
  const user = encodeURIComponent(username)
  const [{ folders }, { fields }] = await Promise.all([
    discogsGet<{ folders: { id: number; name: string }[] }>(`/users/${user}/collection/folders`, token, fetchImpl),
    discogsGet<{ fields: DiscogsField[] }>(`/users/${user}/collection/fields`, token, fetchImpl),
  ])
  return { username, folders, fields }
}

const fieldNamed = (ctx: DiscogsEditContext, name: string) =>
  ctx.fields.find(f => f.name.trim().toLowerCase() === name)

const dropdownOptions = (field: DiscogsField | undefined) =>
  field?.type === 'dropdown' && field.options?.length ? field.options : null

/** The choices the edit form offers, as the owner's Discogs account has them. */
export function editOptions(ctx: DiscogsEditContext): RecordEditOptions {
  return {
    // 0 is "All" and 1 is "Uncategorized", which the app shows as no folder.
    folders: ctx.folders.filter(f => f.id > 1).map(f => f.name).sort((a, b) => a.localeCompare(b)),
    mediaConditions: dropdownOptions(fieldNamed(ctx, 'media condition')),
    sleeveConditions: dropdownOptions(fieldNamed(ctx, 'sleeve condition')),
  }
}

interface FieldWrite {
  column: 'media_condition' | 'sleeve_condition' | 'notes'
  fieldId: number
  value: string
}

interface DiscogsWritePlan {
  fieldWrites: FieldWrite[]
  /** Body for the instance endpoint, if rating or folder change. */
  instance?: { rating?: number; folder_id?: number }
}

const FIELD_NAMES: [FieldWrite['column'], string, string][] = [
  ['media_condition', 'media condition', 'Media Condition'],
  ['sleeve_condition', 'sleeve condition', 'Sleeve Condition'],
  ['notes', 'notes', 'Notes'],
]

/** Checks the edit against the Discogs account before anything is written. Throws a DiscogsError (400) if it cannot be saved. */
export function planDiscogsWrite(ctx: DiscogsEditContext, columns: DiscogsColumns): DiscogsWritePlan {
  const plan: DiscogsWritePlan = { fieldWrites: [] }

  for (const [column, key, label] of FIELD_NAMES) {
    if (!(column in columns)) continue
    const field = fieldNamed(ctx, key)
    if (!field) throw new DiscogsError(`Your Discogs collection has no "${label}" field.`, 400)
    const value = columns[column] ?? ''
    const options = dropdownOptions(field)
    if (value && options && !options.includes(value)) {
      throw new DiscogsError(`"${value}" is not one of the ${label} choices on Discogs.`, 400)
    }
    plan.fieldWrites.push({ column, fieldId: field.id, value })
  }

  if ('rating' in columns || 'folder' in columns) {
    plan.instance = {}
    if ('rating' in columns) plan.instance.rating = columns.rating ?? 0
    if ('folder' in columns) {
      const name = columns.folder
      if (!name || name.toLowerCase() === 'uncategorized') {
        plan.instance.folder_id = 1
      } else {
        const folder = ctx.folders.find(f => f.id > 1 && f.name.toLowerCase() === name.toLowerCase())
        if (!folder) throw new DiscogsError(`There is no folder named "${name}" on Discogs. Create it there first.`, 400)
        plan.instance.folder_id = folder.id
      }
    }
  }
  return plan
}

export interface DiscogsSaveResult {
  /** Columns Discogs accepted, to store here. */
  applied: DiscogsColumns
  /** Set if Discogs refused part of the edit; the columns in applied were still saved there. */
  error?: DiscogsError
}

/**
 * Writes rating, folder, conditions and notes of one collection copy to
 * Discogs. Field values are written before a folder move, while the copy is
 * still in the folder its address names.
 */
export async function saveToDiscogs(opts: {
  token: string
  releaseId: number
  instanceId: number
  columns: DiscogsColumns
  fetchImpl?: typeof fetch
}): Promise<DiscogsSaveResult> {
  const { token, releaseId, instanceId, columns, fetchImpl = fetch } = opts
  const ctx = await fetchEditContext(token, fetchImpl)
  const plan = planDiscogsWrite(ctx, columns)
  const user = encodeURIComponent(ctx.username)

  const { releases } = await discogsGet<{ releases: { instance_id: number; folder_id: number }[] }>(
    `/users/${user}/collection/releases/${releaseId}`, token, fetchImpl,
  )
  const copy = releases.find(r => r.instance_id === instanceId)
  if (!copy) {
    throw new DiscogsError('This copy is no longer in your Discogs collection. Sync to bring the list up to date.', 404)
  }

  const base = `/users/${user}/collection/folders/${copy.folder_id}/releases/${releaseId}/instances/${instanceId}`
  const applied: Record<string, unknown> = {}
  try {
    for (const w of plan.fieldWrites) {
      await discogsPost(`${base}/fields/${w.fieldId}`, { value: w.value }, token, fetchImpl)
      applied[w.column] = columns[w.column]
    }
    if (plan.instance) {
      await discogsPost(base, plan.instance, token, fetchImpl)
      if ('rating' in columns) applied.rating = columns.rating
      if ('folder' in columns) applied.folder = columns.folder
    }
  } catch (err) {
    const error = err instanceof DiscogsError ? err : new DiscogsError(String(err))
    return { applied: applied as DiscogsColumns, error }
  }
  return { applied: applied as DiscogsColumns }
}
