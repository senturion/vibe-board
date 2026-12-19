import type { NewVinylRecord, RecordSortBy, VinylRecord } from '@/lib/types'
import type { Database } from '@/lib/supabase/types'

type RecordRow = Database['public']['Tables']['records']['Row']

/** A row of the records table as the app uses it. */
export function mapRecord(r: RecordRow): VinylRecord {
  return {
    id: r.id,
    artist: r.artist,
    title: r.title,
    label: r.label ?? undefined,
    catalogNumber: r.catalog_number ?? undefined,
    format: r.format ?? undefined,
    released: r.released ?? undefined,
    folder: r.folder ?? undefined,
    discogsReleaseId: r.discogs_release_id ?? undefined,
    discogsInstanceId: r.discogs_instance_id ?? undefined,
    mediaCondition: r.media_condition ?? undefined,
    sleeveCondition: r.sleeve_condition ?? undefined,
    notes: r.notes ?? undefined,
    rating: r.rating ?? undefined,
    purchasePrice: r.purchase_price ?? undefined,
    purchaseCurrency: r.purchase_currency ?? undefined,
    coverUrl: r.cover_url ?? undefined,
    coverThumbUrl: r.cover_thumb_url ?? undefined,
    coverCheckedAt: r.cover_checked_at ? new Date(r.cover_checked_at).getTime() : undefined,
    addedAt: new Date(r.added_at).getTime(),
  }
}

/**
 * Splits CSV text into rows of fields (RFC 4180: quoted fields may hold
 * commas, newlines and doubled quotes). Blank lines are dropped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  row.push(field)
  rows.push(row)
  return rows.filter(r => r.some(f => f.trim() !== ''))
}

export class RecordImportError extends Error {}

/** Header names in a Discogs or Plastic collection export, lower-cased. */
const COLUMNS = {
  catalogNumber: ['catalog#', 'catalog number'],
  artist: ['artist'],
  title: ['title'],
  label: ['label'],
  format: ['format'],
  rating: ['rating'],
  released: ['released'],
  releaseId: ['release_id'],
  folder: ['collectionfolder'],
  added: ['date added'],
  mediaCondition: ['collection media condition'],
  sleeveCondition: ['collection sleeve condition'],
  notes: ['collection notes'],
  purchasePrice: ['plastic purchase price', 'purchase price'],
  purchaseCurrency: ['plastic purchase currency', 'purchase currency'],
} as const

/**
 * Discogs adds a number to tell apart artists with the same name, as in
 * "Prince (2)". It is not part of the name.
 */
export function cleanArtist(name: string): string {
  return name.replace(/\s+\(\d+\)$/, '').trim()
}

function optional(value: string | undefined): string | undefined {
  const v = value?.trim()
  return v ? v : undefined
}

function optionalNumber(value: string | undefined): number | undefined {
  const v = value?.trim()
  if (!v) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** "2026-12-18 16:51:55" in the exporting device's local time. */
function parseAddedAt(value: string | undefined): number | undefined {
  const v = value?.trim()
  if (!v) return undefined
  const t = new Date(v.replace(' ', 'T')).getTime()
  return Number.isNaN(t) ? undefined : t
}

/**
 * Reads a Discogs-format collection CSV, as exported by Discogs or Plastic.
 * Rows without an artist or title are skipped.
 */
export function parseCollectionCsv(text: string, now = Date.now()): NewVinylRecord[] {
  const rows = parseCsv(text)
  if (rows.length === 0) throw new RecordImportError('The file is empty.')

  const header = rows[0].map(h => h.trim().toLowerCase())
  const index = {} as Record<keyof typeof COLUMNS, number>
  for (const [key, names] of Object.entries(COLUMNS) as [keyof typeof COLUMNS, readonly string[]][]) {
    index[key] = header.findIndex(h => names.includes(h))
  }
  if (index.artist < 0 || index.title < 0) {
    throw new RecordImportError(
      'This does not look like a Discogs collection export: it needs Artist and Title columns.',
    )
  }

  const get = (row: string[], key: keyof typeof COLUMNS) =>
    index[key] >= 0 ? row[index[key]] : undefined

  const records: NewVinylRecord[] = []
  for (const row of rows.slice(1)) {
    const artist = cleanArtist(get(row, 'artist') ?? '')
    const title = (get(row, 'title') ?? '').trim()
    if (!artist || !title) continue

    const rating = optionalNumber(get(row, 'rating'))
    const released = optionalNumber(get(row, 'released'))
    const folder = optional(get(row, 'folder'))

    records.push({
      artist,
      title,
      label: optional(get(row, 'label')),
      catalogNumber: optional(get(row, 'catalogNumber')),
      format: optional(get(row, 'format')),
      // Discogs exports 0 for "not rated".
      rating: rating && rating >= 1 && rating <= 5 ? Math.round(rating) : undefined,
      // Discogs exports 0 when the year is unknown.
      released: released && released > 0 ? Math.trunc(released) : undefined,
      folder: folder && folder.toLowerCase() !== 'uncategorized' ? folder : undefined,
      discogsReleaseId: optionalNumber(get(row, 'releaseId')),
      mediaCondition: optional(get(row, 'mediaCondition')),
      sleeveCondition: optional(get(row, 'sleeveCondition')),
      notes: optional(get(row, 'notes')),
      purchasePrice: optionalNumber(get(row, 'purchasePrice')),
      purchaseCurrency: optional(get(row, 'purchaseCurrency')),
      addedAt: parseAddedAt(get(row, 'added')) ?? now,
    })
  }
  return records
}

/**
 * Leaves out records already in the collection, so the same export can be
 * imported again after adding records elsewhere. A record matches on its
 * Discogs release, or on artist and title when there is none.
 */
export function newRecordsOnly(incoming: NewVinylRecord[], existing: VinylRecord[]): NewVinylRecord[] {
  const keyOf = (r: NewVinylRecord) =>
    r.discogsReleaseId !== undefined
      ? `release:${r.discogsReleaseId}`
      : `name:${normalize(r.artist)}|${normalize(r.title)}`
  const seen = new Set(existing.map(keyOf))
  const result: NewVinylRecord[] = []
  for (const record of incoming) {
    const key = keyOf(record)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(record)
  }
  return result
}

/** Lower case, without accents, so "Beyoncé" matches "beyonce". */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/**
 * Records matching every word of the query, in any of their text fields.
 * "beastie 180" finds Beastie Boys pressings on 180 gram vinyl.
 */
export function searchRecords(records: VinylRecord[], query: string): VinylRecord[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return records
  return records.filter(r => {
    const haystack = normalize(
      [r.artist, r.title, r.label, r.catalogNumber, r.format, r.folder, r.notes, r.released]
        .filter(v => v !== undefined)
        .join(' '),
    )
    return words.every(w => haystack.includes(w))
  })
}

/** Artist name for sorting: "The Doors" files under D. */
export function artistSortKey(artist: string): string {
  return normalize(artist).replace(/^the\s+/, '')
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

export function sortRecords(records: VinylRecord[], by: RecordSortBy): VinylRecord[] {
  const byArtist = (a: VinylRecord, b: VinylRecord) =>
    collator.compare(artistSortKey(a.artist), artistSortKey(b.artist)) ||
    (a.released ?? 0) - (b.released ?? 0) ||
    collator.compare(a.title, b.title)

  const sorted = [...records]
  switch (by) {
    case 'title':
      return sorted.sort((a, b) => collator.compare(a.title, b.title) || byArtist(a, b))
    case 'released':
      // Unknown years go last.
      return sorted.sort(
        (a, b) => (a.released ?? Infinity) - (b.released ?? Infinity) || byArtist(a, b),
      )
    case 'added':
      return sorted.sort((a, b) => b.addedAt - a.addedAt)
    case 'artist':
    default:
      return sorted.sort(byArtist)
  }
}
