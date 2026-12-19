/**
 * Looks up cover art for a release on the Discogs API. Server only: it needs
 * DISCOGS_TOKEN, a personal access token from discogs.com/settings/developers.
 * Discogs only includes image URLs in authenticated responses.
 */

const API = 'https://api.discogs.com'
// Discogs rejects requests without a User-Agent.
const USER_AGENT = 'PersonalRecordCollection/1.0'

export interface DiscogsCover {
  coverUrl: string
  thumbUrl: string
}

export type CoverLookup =
  | { kind: 'found'; cover: DiscogsCover }
  /** The release exists, or no longer does, and has no image. */
  | { kind: 'none' }
  /** Too many requests: try again after this many seconds. */
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  | { kind: 'error'; message: string }

export interface CoverLookupResult {
  lookup: CoverLookup
  /** Requests left in Discogs' one-minute window, when it says. */
  rateLimitRemaining?: number
}

interface DiscogsImage {
  type?: string
  uri?: string
  uri150?: string
}

/** The primary image, else the first one. */
export function pickCover(images: DiscogsImage[] | undefined): DiscogsCover | null {
  const usable = (images ?? []).filter(i => i.uri)
  const image = usable.find(i => i.type === 'primary') ?? usable[0]
  if (!image?.uri) return null
  return { coverUrl: image.uri, thumbUrl: image.uri150 || image.uri }
}

export async function lookupCover(
  releaseId: number,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CoverLookupResult> {
  let res: Response
  try {
    res = await fetchImpl(`${API}/releases/${releaseId}`, {
      headers: {
        Authorization: `Discogs token=${token}`,
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      cache: 'no-store',
    })
  } catch (err) {
    return { lookup: { kind: 'error', message: err instanceof Error ? err.message : String(err) } }
  }

  const remainingHeader = res.headers.get('x-discogs-ratelimit-remaining')
  const rateLimitRemaining = remainingHeader === null ? undefined : Number(remainingHeader)

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after'))
    return {
      lookup: { kind: 'rate-limited', retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60 },
      rateLimitRemaining,
    }
  }
  if (res.status === 404) return { lookup: { kind: 'none' }, rateLimitRemaining }
  if (res.status === 401) {
    return { lookup: { kind: 'error', message: 'Discogs refused the token (401). Check DISCOGS_TOKEN.' }, rateLimitRemaining }
  }
  if (!res.ok) {
    return { lookup: { kind: 'error', message: `Discogs answered ${res.status}.` }, rateLimitRemaining }
  }

  const body = (await res.json()) as { images?: DiscogsImage[] }
  const cover = pickCover(body.images)
  return { lookup: cover ? { kind: 'found', cover } : { kind: 'none' }, rateLimitRemaining }
}
