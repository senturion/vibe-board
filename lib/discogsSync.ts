/**
 * Reads the token owner's Discogs collection and works out how to bring the
 * records table in line with it. Discogs is the master copy: records it no
 * longer has are removed, except those that never came from it (CSV imports
 * it cannot match).
 */
import { cleanArtist } from '@/lib/records'

const API = 'https://api.discogs.com'
// Discogs rejects requests without a User-Agent.
const USER_AGENT = 'PersonalRecordCollection/1.0'
const PER_PAGE = 100

export class DiscogsError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** GET a Discogs API path as the token's owner, waiting once if rate limited. */
export async function discogsGet<T>(path: string, token: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await discogsRequest('GET', path, undefined, token, fetchImpl)
  return (await res.json()) as T
}

/** POST a JSON body to a Discogs API path as the token's owner. Discogs answers most edits with 204. */
export async function discogsPost(path: string, body: unknown, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await discogsRequest('POST', path, body, token, fetchImpl)
}

async function discogsRequest(
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  token: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetchImpl(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Discogs token=${token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      })
    } catch (err) {
      throw new DiscogsError(`Could not reach Discogs: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (res.status === 429 && attempt === 0) {
      const wait = Number(res.headers.get('retry-after'))
      await sleep(Math.min(Number.isFinite(wait) && wait > 0 ? wait : 10, 15) * 1000)
      continue
    }
    if (res.status === 401) throw new DiscogsError('Discogs refused the token (401). Check DISCOGS_TOKEN.', 401)
    if (res.status === 429) throw new DiscogsError('Discogs is rate limiting requests. Try again in a minute.', 429)
    if (!res.ok) {
      const detail = await res.json().then((b: { message?: unknown }) => (typeof b?.message === 'string' ? `: ${b.message}` : ''), () => '')
      throw new DiscogsError(`Discogs answered ${res.status} for ${method} ${path.split('?')[0]}${detail}`, res.status)
    }
    return res
  }
}

// --- Discogs response shapes (only the fields used) ---

interface DiscogsArtist { name: string; anv?: string; join?: string }
interface DiscogsLabel { name: string; catno?: string }
interface DiscogsFormat { name?: string; qty?: string; descriptions?: string[]; text?: string }

export interface DiscogsCollectionItem {
  id: number // release id
  instance_id: number // this copy
  folder_id: number
  rating: number
  date_added: string
  notes?: { field_id: number; value: string }[]
  basic_information: {
    id: number
    title: string
    year: number
    thumb?: string
    cover_image?: string
    artists?: DiscogsArtist[]
    labels?: DiscogsLabel[]
    formats?: DiscogsFormat[]
  }
}

interface CollectionPage {
  pagination: { page: number; pages: number; items: number }
  releases: DiscogsCollectionItem[]
}

export interface DiscogsCollection {
  username: string
  items: DiscogsCollectionItem[]
  /** Folder names by id. */
  folders: Map<number, string>
  /** Custom field names by id, such as "Media Condition". */
  fields: Map<number, string>
}

/** The whole collection of the token's owner. Throws unless every page was read. */
export async function fetchCollection(token: string, fetchImpl: typeof fetch = fetch): Promise<DiscogsCollection> {
  const { username } = await discogsGet<{ username: string }>('/oauth/identity', token, fetchImpl)
  const user = encodeURIComponent(username)

  const [{ folders }, { fields }] = await Promise.all([
    discogsGet<{ folders: { id: number; name: string }[] }>(`/users/${user}/collection/folders`, token, fetchImpl),
    discogsGet<{ fields: { id: number; name: string }[] }>(`/users/${user}/collection/fields`, token, fetchImpl),
  ])

  const items: DiscogsCollectionItem[] = []
  let expected = 0
  for (let page = 1; ; page++) {
    const body = await discogsGet<CollectionPage>(
      `/users/${user}/collection/folders/0/releases?per_page=${PER_PAGE}&page=${page}&sort=added&sort_order=desc`,
      token,
      fetchImpl,
    )
    expected = body.pagination.items
    items.push(...body.releases)
    if (page >= body.pagination.pages || body.releases.length === 0) break
  }
  if (items.length !== expected) {
    // A record added or removed mid-sync shifts the pages; a later sync settles it.
    throw new DiscogsError(`Discogs listed ${expected} records but returned ${items.length}. Try again.`)
  }

  return {
    username,
    items,
    folders: new Map(folders.map(f => [f.id, f.name])),
    fields: new Map(fields.map(f => [f.id, f.name])),
  }
}

// --- Mapping to the records table ---

/** Columns a sync sets. Purchase price is left alone: Discogs has no such field. */
export interface SyncedColumns {
  discogs_instance_id: number
  discogs_release_id: number
  artist: string
  title: string
  label: string | null
  catalog_number: string | null
  format: string | null
  released: number | null
  folder: string | null
  rating: number | null
  media_condition: string | null
  sleeve_condition: string | null
  notes: string | null
  cover_url: string | null
  cover_thumb_url: string | null
  cover_checked_at: string
  added_at: string
}

const unique = (values: (string | undefined)[]) =>
  [...new Set(values.map(v => v?.trim()).filter((v): v is string => !!v))]

/** "Simon & Garfunkel", "Jay-Z, Kanye West": Discogs gives the joiner per artist. */
export function artistName(artists: DiscogsArtist[] | undefined): string {
  const list = artists ?? []
  let out = ''
  for (let i = 0; i < list.length; i++) {
    out += cleanArtist(list[i].name)
    if (i < list.length - 1) {
      const join = list[i].join?.trim()
      out += !join || join === ',' ? ', ' : ` ${join} `
    }
  }
  return out.trim()
}

/** "LP, Album, RE, 180g", like Discogs' CSV export: descriptions and free text, without "Vinyl". */
export function formatText(formats: DiscogsFormat[] | undefined): string | null {
  const parts = (formats ?? []).flatMap(f => [...(f.descriptions ?? []), f.text])
  const text = unique(parts).join(', ')
  return text || null
}

/** Discogs serves a blank spacer image where a release has none. */
function imageUrl(url: string | undefined): string | null {
  if (!url || /spacer\.gif/.test(url)) return null
  return url
}

export function toColumns(item: DiscogsCollectionItem, collection: Pick<DiscogsCollection, 'folders' | 'fields'>, now: Date): SyncedColumns {
  const info = item.basic_information
  const noteByName = new Map<string, string>()
  for (const n of item.notes ?? []) {
    const name = collection.fields.get(n.field_id)?.toLowerCase()
    if (name && n.value.trim()) noteByName.set(name, n.value.trim())
  }
  const folder = collection.folders.get(item.folder_id)
  const cover = imageUrl(info.cover_image)

  return {
    discogs_instance_id: item.instance_id,
    discogs_release_id: item.id,
    artist: artistName(info.artists) || 'Unknown artist',
    title: info.title?.trim() || 'Untitled',
    label: unique((info.labels ?? []).map(l => l.name)).join(' / ') || null,
    catalog_number: unique((info.labels ?? []).map(l => l.catno).filter(c => c?.toLowerCase() !== 'none')).join(', ') || null,
    format: formatText(info.formats),
    released: info.year > 0 ? info.year : null,
    // Folder 1 is Discogs' default "Uncategorized"; the app shows no folder as that.
    folder: item.folder_id === 1 || !folder || folder.toLowerCase() === 'uncategorized' ? null : folder,
    rating: item.rating >= 1 && item.rating <= 5 ? item.rating : null,
    media_condition: noteByName.get('media condition') ?? null,
    sleeve_condition: noteByName.get('sleeve condition') ?? null,
    notes: noteByName.get('notes') ?? null,
    cover_url: cover,
    cover_thumb_url: imageUrl(info.thumb) ?? cover,
    cover_checked_at: now.toISOString(),
    added_at: new Date(item.date_added).toISOString(),
  }
}

// --- Planning ---

export interface ExistingRecord {
  id: string
  discogs_instance_id: number | null
  discogs_release_id: number | null
}

export interface SyncPlan {
  /** Records imported from a CSV that are now matched to a Discogs copy. */
  adopt: { id: string; instanceId: number }[]
  /** Discogs copies with no record yet. */
  insert: number[]
  /** Copies already linked, to refresh from Discogs. */
  update: number[]
  /** Records linked to copies no longer on Discogs. */
  remove: string[]
}

/**
 * Matches the collection to the table. A record already linked to a Discogs
 * copy is matched by that copy. A CSV import, not yet linked, is matched by
 * its release, one copy each, so two copies of one release stay two records.
 */
export function planSync(existing: ExistingRecord[], instances: { instanceId: number; releaseId: number }[]): SyncPlan {
  const linked = new Set(existing.filter(r => r.discogs_instance_id !== null).map(r => r.discogs_instance_id!))
  const unlinkedByRelease = new Map<number, string[]>()
  for (const r of existing) {
    if (r.discogs_instance_id === null && r.discogs_release_id !== null) {
      const ids = unlinkedByRelease.get(r.discogs_release_id) ?? []
      ids.push(r.id)
      unlinkedByRelease.set(r.discogs_release_id, ids)
    }
  }

  const plan: SyncPlan = { adopt: [], insert: [], update: [], remove: [] }
  const onDiscogs = new Set<number>()
  for (const { instanceId, releaseId } of instances) {
    onDiscogs.add(instanceId)
    if (linked.has(instanceId)) {
      plan.update.push(instanceId)
      continue
    }
    const candidate = unlinkedByRelease.get(releaseId)?.shift()
    if (candidate) plan.adopt.push({ id: candidate, instanceId })
    else plan.insert.push(instanceId)
  }
  plan.remove = existing
    .filter(r => r.discogs_instance_id !== null && !onDiscogs.has(r.discogs_instance_id))
    .map(r => r.id)
  return plan
}
