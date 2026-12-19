import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import type { VinylRecord } from '@/lib/types'
import { mapRecord, searchRecords, sortRecords } from '@/lib/records'

// Service-role calls bypass RLS; we MUST scope every query by user_id ourselves.
export type RecordToolDeps = {
  getClient: () => SupabaseClient<Database>
  ownerId: () => string
}

type McpResult = {
  content: Array<{ type: 'text'; text: string }>
}

const ok = (value: unknown): McpResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})

// Minimal MCP server surface — typed loosely so tests can pass a stub.
type ServerLike = {
  tool: (
    name: string,
    description: string,
    inputSchemaShape: Record<string, z.ZodTypeAny>,
    handler: (args: unknown) => Promise<McpResult>,
  ) => unknown
}

type RecordRow = Database['public']['Tables']['records']['Row']

const PAGE_SIZE = 1000
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 500
const UNCATEGORIZED = 'Uncategorized'

// ---------- search_records ----------

export const searchRecordsShape = {
  query: z.string().optional(),
  folder: z.string().optional(),
  sort: z.enum(['artist', 'title', 'released', 'added']).optional(),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
}
export type SearchRecordsArgs = z.infer<z.ZodObject<typeof searchRecordsShape>>

async function loadRecords(deps: RecordToolDeps): Promise<VinylRecord[]> {
  const supabase = deps.getClient()
  const owner = deps.ownerId()
  const rows: RecordRow[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('records')
      .select('*')
      .eq('user_id', owner)
      .order('added_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as RecordRow[]))
    if (!data || data.length < PAGE_SIZE) break
  }
  return rows.map(mapRecord)
}

/** What Claude gets for each record: no ids or image addresses, dates as YYYY-MM-DD. */
function describe(r: VinylRecord) {
  const out: Record<string, unknown> = {
    artist: r.artist,
    title: r.title,
    year: r.released ?? null,
    label: r.label ?? null,
    catalog_number: r.catalogNumber ?? null,
    format: r.format ?? null,
    folder: r.folder ?? UNCATEGORIZED,
    added: new Date(r.addedAt).toISOString().slice(0, 10),
  }
  if (r.rating) out.rating = r.rating
  if (r.mediaCondition) out.media_condition = r.mediaCondition
  if (r.sleeveCondition) out.sleeve_condition = r.sleeveCondition
  if (r.notes) out.notes = r.notes
  if (r.purchasePrice !== undefined) {
    out.purchase_price = r.purchasePrice
    if (r.purchaseCurrency) out.purchase_currency = r.purchaseCurrency
  }
  if (r.discogsReleaseId !== undefined) out.discogs_url = `https://www.discogs.com/release/${r.discogsReleaseId}`
  return out
}

export async function searchRecordsTool(args: SearchRecordsArgs, deps: RecordToolDeps): Promise<McpResult> {
  const all = await loadRecords(deps)

  const folderCounts = new Map<string, number>()
  for (const r of all) {
    const f = r.folder ?? UNCATEGORIZED
    folderCounts.set(f, (folderCounts.get(f) ?? 0) + 1)
  }

  const wantedFolder = args.folder?.trim().toLowerCase()
  const inFolder = wantedFolder
    ? all.filter(r => (r.folder ?? UNCATEGORIZED).toLowerCase() === wantedFolder)
    : all
  const matches = sortRecords(searchRecords(inFolder, args.query ?? ''), args.sort ?? 'artist')
  const limit = args.limit ?? DEFAULT_LIMIT

  return ok({
    collection_size: all.length,
    folders: Object.fromEntries([...folderCounts].sort(([a], [b]) => a.localeCompare(b))),
    matches: matches.length,
    returned: Math.min(matches.length, limit),
    records: matches.slice(0, limit).map(describe),
  })
}

// ---------- registration ----------

export function registerRecordTools(server: ServerLike, deps: RecordToolDeps) {
  server.tool(
    'search_records',
    'Search the owner’s vinyl record collection. `query` matches artist, title, label, catalogue number, format, folder, notes and year; every word must match, ignoring case and accents (e.g. "beastie 180" finds Beastie Boys 180 gram pressings). Omit `query` to list records. `folder` limits to one folder by exact name ("Uncategorized" for records without one). `sort`: artist (default; ignores a leading "The"), title, released (pressing year, oldest first), added (newest first). `limit` 1–500, default 50. Year is the year of that pressing, not the album’s original release. Returns { collection_size, folders: {name: count}, matches, returned, records }.',
    searchRecordsShape,
    (args) => searchRecordsTool(args as SearchRecordsArgs, deps),
  )
}
