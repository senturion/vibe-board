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

export async function fetchDiscogsDetails(
  releaseId: number,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Omit<RecordExtraDetails, 'appleMusicUrl' | 'appleMusicExact'>> {
  const release = await discogsGet<DiscogsRelease>(`/releases/${releaseId}`, token, fetchImpl)
  let originalYear: number | undefined
  if (release.master_id) {
    try {
      const master = await discogsGet<{ year?: number }>(`/masters/${release.master_id}`, token, fetchImpl)
      if (master.year && master.year > 0) originalYear = master.year
    } catch {
      // The original year is a nicety; the rest still shows.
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
  collectionName?: string
  artistName?: string
  collectionViewUrl?: string
}

/**
 * The album's Apple Music page, found with Apple's public search API. Only
 * a match on both artist and title counts; otherwise a search link, so the
 * link never opens a different album.
 */
export async function findAppleMusicAlbum(
  artist: string,
  title: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string; exact: boolean }> {
  const fallback = { url: appleMusicSearchUrl(artist, title), exact: false }
  try {
    const term = encodeURIComponent(`${artist} ${title}`)
    const res = await fetchImpl(
      `https://itunes.apple.com/search?term=${term}&entity=album&limit=25&country=${APPLE_STOREFRONT}`,
      { cache: 'no-store' },
    )
    if (!res.ok) return fallback
    const body = (await res.json()) as { results?: ITunesAlbum[] }
    const wantArtist = normalizeTitle(artist)
    const candidates = (body.results ?? []).filter(a => a.collectionViewUrl && normalizeTitle(a.artistName ?? '') === wantArtist)
    // The same title as written first; then the same album with an edition
    // note, such as "(Remastered)", but not a live or remixed one.
    const match =
      candidates.find(a => normalizeTitle(a.collectionName ?? '', false) === normalizeTitle(title, false)) ??
      candidates.find(a => {
        const name = a.collectionName ?? ''
        return normalizeTitle(name) === normalizeTitle(title) && !(OTHER_RECORDING.test(name) && !OTHER_RECORDING.test(title))
      })
    if (!match?.collectionViewUrl) return fallback
    const url = new URL(match.collectionViewUrl)
    url.searchParams.delete('uo') // affiliate tracking
    return { url: url.toString(), exact: true }
  } catch {
    return fallback
  }
}
