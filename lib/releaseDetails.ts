/**
 * Extra details for one record, fetched when it is opened: genres, styles,
 * country, tracklist and original year from Discogs, and a link to the
 * album on Apple Music.
 */
import { discogsGet } from '@/lib/discogsSync'
import type { RecordExtraDetails, RecordTrack } from '@/lib/types'

interface DiscogsTrack {
  position?: string
  type_?: string
  title?: string
  duration?: string
}

interface DiscogsRelease {
  year?: number
  country?: string
  genres?: string[]
  styles?: string[]
  master_id?: number
  tracklist?: DiscogsTrack[]
  community?: { have?: number; want?: number; rating?: { average?: number; count?: number } }
}

/** Tracks, with headings ("Side A") kept as headings and sub-tracks dropped. */
export function toTracks(list: DiscogsTrack[] | undefined): RecordTrack[] {
  const out: RecordTrack[] = []
  for (const t of list ?? []) {
    const title = t.title?.trim()
    if (!title) continue
    if (t.type_ === 'heading') out.push({ heading: true, title })
    else if (!t.type_ || t.type_ === 'track') {
      out.push({ position: t.position?.trim() || undefined, title, duration: t.duration?.trim() || undefined })
    }
  }
  return out
}

export type DiscogsDetails = Omit<RecordExtraDetails, 'appleMusicUrl' | 'appleMusicExact'>

export async function fetchDiscogsDetails(
  releaseId: number,
  token: string,
  fetchImpl: typeof fetch = fetch,
  /** Filled with why the original year could not be read, for the log. */
  notes: { masterFailure?: string } = {},
): Promise<DiscogsDetails> {
  const release = await discogsGet<DiscogsRelease>(`/releases/${releaseId}`, token, fetchImpl)
  let originalYear: number | undefined
  if (release.master_id) {
    try {
      const master = await discogsGet<{ year?: number }>(`/masters/${release.master_id}`, token, fetchImpl)
      if (master.year && master.year > 0) originalYear = master.year
    } catch (err) {
      // The original year is a nicety; the rest still shows.
      notes.masterFailure = err instanceof Error ? err.message : String(err)
    }
  }
  const rating = release.community?.rating
  return {
    genres: release.genres ?? [],
    styles: release.styles ?? [],
    country: release.country?.trim() || undefined,
    originalYear,
    tracklist: toTracks(release.tracklist),
    community: release.community
      ? {
          have: release.community.have ?? 0,
          want: release.community.want ?? 0,
          rating: rating?.count ? { average: rating.average ?? 0, count: rating.count } : undefined,
        }
      : undefined,
  }
}

/** What one Discogs details lookup did, for the server log. */
export interface DiscogsLookup {
  details: DiscogsDetails | null
  /** Why nothing was asked: no token, or a record imported without a Discogs release. */
  skipped?: string
  /** Why the release could not be read. */
  failure?: string
  /** Why the original year (from the master release) could not be read. */
  masterFailure?: string
  ms: number
}

/** The release's details from Discogs, with what happened, never throwing. */
export async function lookupDiscogsDetails(
  releaseId: number | null | undefined,
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscogsLookup> {
  const started = Date.now()
  if (!token) return { details: null, skipped: 'DISCOGS_TOKEN is not set', ms: 0 }
  if (!releaseId) return { details: null, skipped: 'the record has no Discogs release', ms: 0 }
  const notes: { masterFailure?: string } = {}
  try {
    const details = await fetchDiscogsDetails(releaseId, token, fetchImpl, notes)
    return { details, masterFailure: notes.masterFailure, ms: Date.now() - started }
  } catch (err) {
    return { details: null, failure: err instanceof Error ? err.message : String(err), ms: Date.now() - started }
  }
}

/** One log line for a Discogs lookup: what came back, or why not. */
export function describeDiscogsLookup(artist: string, title: string, releaseId: number | null | undefined, lookup: DiscogsLookup): string {
  const asked = `"${artist} – ${title}"${releaseId ? ` (release ${releaseId})` : ''}`
  if (lookup.skipped) return `[discogs] skipped ${asked}: ${lookup.skipped}`
  if (!lookup.details) return `[discogs] failed ${asked}: ${lookup.failure} (${lookup.ms} ms)`
  const d = lookup.details
  const tracks = (d.tracklist ?? []).filter(t => !t.heading).length
  const tags = new Set([...(d.genres ?? []), ...(d.styles ?? [])]).size
  const parts = [
    `${tracks} track${tracks === 1 ? '' : 's'}`,
    `${tags} tag${tags === 1 ? '' : 's'}`,
    d.country ? `country ${d.country}` : 'no country',
    d.originalYear ? `first released ${d.originalYear}` : lookup.masterFailure ? `original year not read: ${lookup.masterFailure}` : 'no original year',
    d.community ? `${d.community.have} have` : 'no community counts',
  ]
  return `[discogs] found ${asked}: ${parts.join(', ')} (${lookup.ms} ms)`
}

// --- Apple Music ---

const APPLE_STOREFRONT = 'ca'

/** Lower case, no accents or punctuation, "&" as "and", no leading "the". Edition notes are kept unless `stripEdition`. */
export function normalizeTitle(s: string, stripEdition = true): string {
  let t = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (stripEdition) {
    t = t
      .replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ') // (Remastered), [Deluxe Edition]
      .replace(/\s+-\s+(single|ep)$/, '')
  }
  return t
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^the /, '')
}

/** Notes that mean a different recording, not another edition of the same one. */
const OTHER_RECORDING = /\b(live|remix(es)?|instrumentals?|acoustic|demos?|karaoke|covers?|tribute|commentary|unplugged)\b/i

export function appleMusicSearchUrl(artist: string, title: string): string {
  return `https://music.apple.com/${APPLE_STOREFRONT}/search?term=${encodeURIComponent(`${artist} ${title}`)}`
}

interface ITunesAlbum {
  wrapperType?: string
  collectionName?: string
  artistName?: string
  collectionViewUrl?: string
  artistId?: number
}

/** An artist name for comparing: no accents, punctuation, spaces or leading "the"; "&" and "+" as "and". */
export function artistKey(s: string): string {
  return s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\(\d+\)$/, '') // Discogs' "Artist (2)"
    .replace(/[&+]/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '')
}

/**
 * Whether Apple's artist is the record's. Also true for one named part of a
 * joint credit ("MF Doom And Madlib - Madvillain" is Madvillain on Apple).
 */
export function sameArtist(ours: string, theirs: string): boolean {
  const key = artistKey(theirs)
  if (!key) return false
  if (artistKey(ours) === key) return true
  const parts = ours.split(/\s+(?:and|&|\+|-|x|with|feat\.?|featuring)\s+|\s*,\s*|\s*\/\s*/i)
  return parts.length > 1 && parts.some(p => artistKey(p) === key)
}

/** Words that name an edition of the same album, not a different one. */
const EDITION_WORDS = new Set([
  'deluxe', 'edition', 'remaster', 'remastered', 'anniversary', 'expanded', 'version', 'super', 'bonus',
  'track', 'tracks', 'special', 'legacy', 'collectors', 'collector', 's', 'reissue', 'mono', 'stereo',
  'original', 'mix', 'complete', 'definitive', 'the', 'and', 'of', 'with', 'year', 'years', 'th', 'vol',
])
const isYear = (w: string) => /^(19|20)\d\d$/.test(w)

/** Extra words that only name an edition. A bare number counts only as a year or beside "anniversary": "Run The Jewels 2" is another album. */
function onlyEditionWords(extra: string[]): boolean {
  const anniversary = extra.includes('anniversary')
  return extra.every(w => EDITION_WORDS.has(w) || isYear(w) || (anniversary && /^\d+$/.test(w)))
}

/** For comparing: ordinals as numbers ("25th" as "25"), "pt" as "part". */
const comparable = (t: string) => t.replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1').replace(/\bpt\b/g, 'part')

/**
 * How well Apple's album title fits the record's: 3 the same as written, 2 the
 * same apart from edition notes or spacing, 1 the same with only edition words
 * added on either side ("Thriller 25" and "Thriller (25th Anniversary) [Deluxe
 * Edition]"). 0 for anything else, and for a live, remixed or otherwise
 * different recording.
 */
export function titleFit(ours: string, theirs: string): number {
  if (OTHER_RECORDING.test(theirs) && !OTHER_RECORDING.test(ours)) return 0
  if (normalizeTitle(theirs, false) === normalizeTitle(ours, false)) return 3
  const a = comparable(normalizeTitle(ours))
  const b = comparable(normalizeTitle(theirs))
  if (!a || !b) return 0
  if (a === b || a.replace(/ /g, '') === b.replace(/ /g, '')) return 2
  const full = (s: string) => comparable(normalizeTitle(s, false).replace(/\b(ep|single)$/, '').trim())
  for (const [short, long] of [[a, b], [b, a], [a, full(theirs)], [full(ours), b]]) {
    if (short && long.startsWith(`${short} `) && onlyEditionWords(long.slice(short.length).trim().split(' '))) return 1
  }
  return 0
}

/** The best album by the record's artist, or undefined when none fits. */
export function pickAlbum(artist: string, title: string, albums: ITunesAlbum[]): ITunesAlbum | undefined {
  let best: ITunesAlbum | undefined
  let bestFit = 0
  for (const album of albums) {
    if (!album.collectionViewUrl || !album.collectionName || !sameArtist(artist, album.artistName ?? '')) continue
    const fit = titleFit(title, album.collectionName)
    // On a tie the shorter name: the plain album rather than a box set.
    if (fit > bestFit || (fit > 0 && fit === bestFit && album.collectionName.length < best!.collectionName!.length)) {
      best = album
      bestFit = fit
    }
  }
  return best
}

const ITUNES = 'https://itunes.apple.com'

async function itunes(path: string, fetchImpl: typeof fetch): Promise<ITunesAlbum[]> {
  const res = await fetchImpl(`${ITUNES}${path}&country=${APPLE_STOREFRONT}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(res.status === 429 ? 'Apple answered 429 (rate limited)' : `Apple answered ${res.status}`)
  return ((await res.json()) as { results?: ITunesAlbum[] }).results ?? []
}

/**
 * The album's Apple Music page, found with Apple's public search API. Tries,
 * in turn and until one finds it: the artist and title together; the title
 * alone; the artist's whole album list. Only a match on both artist and title
 * counts; otherwise a search link, so the link never opens a different album.
 */
/** What one Apple Music lookup did, for the server log. */
export interface AppleMusicLookup {
  url: string
  exact: boolean
  /** The search that found the album, when one did. */
  foundBy?: 'artist and title' | 'title' | 'artist albums'
  /** The album Apple returned, as Apple names it and its artist. */
  matched?: string
  /** Searches made, of the three; each is one request, the last up to three. */
  searches: number
  /** Why it stopped early: Apple refused or could not be reached. */
  failure?: string
  ms: number
}

export async function findAppleMusicAlbum(
  artist: string,
  title: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppleMusicLookup> {
  const started = Date.now()
  const plainTitle = title.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || title
  const searches: [NonNullable<AppleMusicLookup['foundBy']>, () => Promise<ITunesAlbum[]>][] = [
    ['artist and title', () => itunes(`/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=album&limit=25`, fetchImpl)],
    ['title', () => itunes(`/search?term=${encodeURIComponent(plainTitle)}&attribute=albumTerm&entity=album&limit=50`, fetchImpl)],
    ['artist albums', async () => {
      const artists = (await itunes(`/search?term=${encodeURIComponent(artist)}&entity=musicArtist&limit=10`, fetchImpl))
        .filter(a => a.artistId && sameArtist(artist, a.artistName ?? ''))
        .slice(0, 2)
      const lists = await Promise.all(artists.map(a => itunes(`/lookup?id=${a.artistId}&entity=album&limit=200`, fetchImpl)))
      return lists.flat().filter(a => a.wrapperType === 'collection')
    }],
  ]
  const miss = (made: number, failure?: string): AppleMusicLookup => ({
    url: appleMusicSearchUrl(artist, title), exact: false, searches: made, failure, ms: Date.now() - started,
  })
  for (const [index, [name, search]] of searches.entries()) {
    try {
      const match = pickAlbum(artist, title, await search())
      if (match?.collectionViewUrl) {
        const url = new URL(match.collectionViewUrl)
        url.searchParams.delete('uo') // affiliate tracking
        return {
          url: url.toString(),
          exact: true,
          foundBy: name,
          matched: `${match.artistName} – ${match.collectionName}`,
          searches: index + 1,
          ms: Date.now() - started,
        }
      }
    } catch (err) {
      // Rate limited or unreachable: a later search will not do better.
      return miss(index + 1, err instanceof Error ? err.message : String(err))
    }
  }
  return miss(searches.length)
}

/** One log line for a lookup: what was asked, and what Apple gave or why not. */
export function describeAppleLookup(artist: string, title: string, lookup: AppleMusicLookup): string {
  const asked = `"${artist} – ${title}"`
  const cost = `${lookup.searches} search${lookup.searches === 1 ? '' : 'es'}, ${lookup.ms} ms`
  if (lookup.exact) return `[apple-music] found ${asked} by ${lookup.foundBy}: "${lookup.matched}" ${lookup.url} (${cost})`
  if (lookup.failure) return `[apple-music] stopped ${asked}: ${lookup.failure}; linking to a search (${cost})`
  return `[apple-music] not found ${asked}; linking to a search (${cost})`
}
