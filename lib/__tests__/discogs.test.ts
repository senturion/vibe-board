import { describe, expect, it, vi } from 'vitest'
import { lookupCover, pickCover } from '../discogs'

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

describe('pickCover', () => {
  it('prefers the primary image', () => {
    expect(pickCover([
      { type: 'secondary', uri: 'back.jpg', uri150: 'back150.jpg' },
      { type: 'primary', uri: 'front.jpg', uri150: 'front150.jpg' },
    ])).toEqual({ coverUrl: 'front.jpg', thumbUrl: 'front150.jpg' })
  })

  it('falls back to the first image, and to the full image for the thumbnail', () => {
    expect(pickCover([{ type: 'secondary', uri: 'a.jpg' }])).toEqual({ coverUrl: 'a.jpg', thumbUrl: 'a.jpg' })
  })

  it('returns null without images', () => {
    expect(pickCover(undefined)).toBeNull()
    expect(pickCover([{ type: 'primary' }])).toBeNull()
  })
})

describe('lookupCover', () => {
  it('sends the token and a User-Agent, and reads the cover and rate limit', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      response(200, { images: [{ type: 'primary', uri: 'f.jpg', uri150: 't.jpg' }] }, { 'x-discogs-ratelimit-remaining': '42' }),
    )
    const result = await lookupCover(22840, 'secret', fetchImpl)
    expect(result).toEqual({ lookup: { kind: 'found', cover: { coverUrl: 'f.jpg', thumbUrl: 't.jpg' } }, rateLimitRemaining: 42 })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.discogs.com/releases/22840')
    expect(init.headers.Authorization).toBe('Discogs token=secret')
    expect(init.headers['User-Agent']).toBeTruthy()
  })

  it('reports a release without images, or one that is gone, as none', async () => {
    expect((await lookupCover(1, 't', vi.fn().mockResolvedValue(response(200, {})))).lookup).toEqual({ kind: 'none' })
    expect((await lookupCover(1, 't', vi.fn().mockResolvedValue(response(404, {})))).lookup).toEqual({ kind: 'none' })
  })

  it('reports rate limiting with the wait', async () => {
    const res = response(429, {}, { 'retry-after': '30' })
    expect((await lookupCover(1, 't', vi.fn().mockResolvedValue(res))).lookup).toEqual({ kind: 'rate-limited', retryAfterSeconds: 30 })
    expect((await lookupCover(1, 't', vi.fn().mockResolvedValue(response(429, {})))).lookup).toEqual({ kind: 'rate-limited', retryAfterSeconds: 60 })
  })

  it('reports a refused token and network failures as errors', async () => {
    expect((await lookupCover(1, 't', vi.fn().mockResolvedValue(response(401, {})))).lookup.kind).toBe('error')
    expect((await lookupCover(1, 't', vi.fn().mockRejectedValue(new Error('offline')))).lookup).toEqual({ kind: 'error', message: 'offline' })
  })
})
