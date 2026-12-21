import { describe, expect, it, vi } from 'vitest'
import { appleMusicSearchUrl, fetchDiscogsDetails, findAppleMusicAlbum, normalizeTitle, sameArtist, titleFit, toTracks } from '../releaseDetails'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('toTracks', () => {
  it('keeps tracks and headings, drops index sub-tracks and blanks', () => {
    expect(toTracks([
      { type_: 'heading', title: 'Side One' },
      { type_: 'track', position: 'A1', title: 'Mysterons', duration: '5:02' },
      { type_: 'index', position: 'A2', title: 'Medley' },
      { type_: 'track', position: 'A3', title: ' ' },
      { position: 'B1', title: 'Roads', duration: '' },
    ])).toEqual([
      { heading: true, title: 'Side One' },
      { position: 'A1', title: 'Mysterons', duration: '5:02' },
      { position: 'B1', title: 'Roads', duration: undefined },
    ])
  })
})

describe('fetchDiscogsDetails', () => {
  it('reads the release and the original year from its master', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/releases/1544992')) {
        return json({ year: 2008, country: 'Europe', genres: ['Electronic'], styles: ['Trip Hop'], master_id: 7, tracklist: [{ type_: 'track', position: 'A1', title: 'Silence', duration: '4:58' }], community: { have: 12000, want: 3400, rating: { average: 4.61, count: 900 } } })
      }
      if (url.endsWith('/masters/7')) return json({ year: 1997 })
      return json({}, 404)
    })
    const d = await fetchDiscogsDetails(1544992, 't', fetchImpl as unknown as typeof fetch)
    expect(d).toEqual({
      genres: ['Electronic'], styles: ['Trip Hop'], country: 'Europe', originalYear: 1997,
      tracklist: [{ position: 'A1', title: 'Silence', duration: '4:58' }],
      community: { have: 12000, want: 3400, rating: { average: 4.61, count: 900 } },
    })
  })

  it('still answers when the master cannot be read', async () => {
    const fetchImpl = vi.fn(async (url: string) => (url.includes('/masters/') ? json({}, 500) : json({ master_id: 7, genres: ['Rock'] })))
    const d = await fetchDiscogsDetails(1, 't', fetchImpl as unknown as typeof fetch)
    expect(d.originalYear).toBeUndefined()
    expect(d.genres).toEqual(['Rock'])
  })
})

describe('normalizeTitle', () => {
  it('ignores case, accents, edition notes, punctuation and a leading "The"', () => {
    expect(normalizeTitle('OK Computer (Remastered)')).toBe('ok computer')
    expect(normalizeTitle('Homogénic [Deluxe Edition]')).toBe('homogenic')
    expect(normalizeTitle('The Beastie Boys')).toBe('beastie boys')
    expect(normalizeTitle('Florence + The Machine')).toBe('florence the machine')
    expect(normalizeTitle('Simon & Garfunkel')).toBe(normalizeTitle('Simon and Garfunkel'))
    expect(normalizeTitle('Roads - Single')).toBe('roads')
  })
})

describe('findAppleMusicAlbum', () => {
  it('links to the album when artist and title match, without tracking', async () => {
    const fetchImpl = vi.fn(async () => json({ results: [
      { artistName: 'Portishead', collectionName: 'Dummy (Live)', collectionViewUrl: 'https://music.apple.com/ca/album/x/1?uo=4' },
      { artistName: 'Portishead', collectionName: 'Dummy', collectionViewUrl: 'https://music.apple.com/ca/album/dummy/1440656131?uo=4' },
    ] }))
    expect(await findAppleMusicAlbum('Portishead', 'Dummy', fetchImpl as unknown as typeof fetch)).toEqual({
      url: 'https://music.apple.com/ca/album/dummy/1440656131', exact: true,
    })
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain('country=ca')
  })

  it('accepts another edition of the album but never a live or remixed one', async () => {
    const remaster = vi.fn(async () => json({ results: [
      { artistName: 'Radiohead', collectionName: 'OK Computer (Live)', collectionViewUrl: 'https://music.apple.com/ca/album/live/1' },
      { artistName: 'Radiohead', collectionName: 'OK Computer (Remastered)', collectionViewUrl: 'https://music.apple.com/ca/album/remaster/2' },
    ] }))
    expect((await findAppleMusicAlbum('Radiohead', 'OK Computer', remaster as unknown as typeof fetch)).url).toBe('https://music.apple.com/ca/album/remaster/2')
    const onlyLive = vi.fn(async () => json({ results: [
      { artistName: 'Radiohead', collectionName: 'OK Computer (Live)', collectionViewUrl: 'https://music.apple.com/ca/album/live/1' },
    ] }))
    expect((await findAppleMusicAlbum('Radiohead', 'OK Computer', onlyLive as unknown as typeof fetch)).exact).toBe(false)
    // Unless the record itself is the live album.
    expect((await findAppleMusicAlbum('Radiohead', 'OK Computer (Live)', onlyLive as unknown as typeof fetch)).exact).toBe(true)
  })

  it('falls back to a search when nothing matches or the lookup fails', async () => {
    const other = vi.fn(async () => json({ results: [{ artistName: 'Someone Else', collectionName: 'Dummy', collectionViewUrl: 'https://music.apple.com/x' }] }))
    expect(await findAppleMusicAlbum('Portishead', 'Dummy', other as unknown as typeof fetch)).toEqual({
      url: appleMusicSearchUrl('Portishead', 'Dummy'), exact: false,
    })
    const broken = vi.fn(async () => { throw new Error('offline') })
    expect((await findAppleMusicAlbum('Portishead', 'Dummy', broken as unknown as typeof fetch)).exact).toBe(false)
    expect(appleMusicSearchUrl('Portishead', 'Dummy')).toBe('https://music.apple.com/ca/search?term=Portishead%20Dummy')
  })
})

describe('sameArtist', () => {
  it('ignores punctuation, "the", "+" and Discogs numbering', () => {
    expect(sameArtist('Notorious B.I.G.', 'The Notorious B.I.G.')).toBe(true)
    expect(sameArtist('EL-P', 'El-P')).toBe(true)
    expect(sameArtist('EL-P', 'Elp')).toBe(true)
    expect(sameArtist('Florence And The Machine', 'Florence + the Machine')).toBe(true)
    expect(sameArtist('Prince And The Revolution', 'Prince & The Revolution')).toBe(true)
    expect(sameArtist('Björk', 'Bjork')).toBe(true)
    expect(sameArtist('Air (2)', 'AIR')).toBe(true)
  })

  it('accepts one named part of a joint credit, but not another artist', () => {
    expect(sameArtist('MF Doom And Madlib - Madvillain', 'Madvillain')).toBe(true)
    expect(sameArtist('Beastie Boys', 'Beastie Boys Tribute Band')).toBe(false)
    expect(sameArtist('Prince', 'Prince & The Revolution')).toBe(false)
  })
})

describe('titleFit', () => {
  it('ranks the same title above another edition, and edition words above nothing', () => {
    expect(titleFit('Dummy', 'Dummy')).toBe(3)
    expect(titleFit('OK Computer', 'OK Computer (Remastered)')).toBe(2)
    expect(titleFit('Thriller 25', 'Thriller 25 Super Deluxe Edition')).toBe(1)
    expect(titleFit('Random Access Memories (10th Anniversary Edition)', 'Random Access Memories')).toBeGreaterThan(0)
    expect(titleFit("Paul's Boutique", "Paul's Boutique 20th Anniversary Remastered Edition")).toBe(1)
    expect(titleFit('Thriller 25', 'Thriller (25th Anniversary) [Deluxe Edition]')).toBe(1)
    expect(titleFit('Hotsaucecommitteeparttwo', 'Hot Sauce Committee, Pt. Two')).toBe(2)
  })

  it('refuses a different album that only starts the same', () => {
    expect(titleFit('Homework', 'Homework (Remixes)')).toBe(0)
    expect(titleFit('Check Your Head', 'Check Your Head Live in Tokyo')).toBe(0)
    expect(titleFit('The Doors', 'The Doors Greatest Hits')).toBe(0)
    expect(titleFit('Fear Of A Black Planet', 'Fear Of A Black Planet Instrumentals')).toBe(0)
    // A number is a sequel, not an edition.
    expect(titleFit('Run The Jewels 2', 'Run The Jewels')).toBe(0)
    expect(titleFit('Run The Jewels', 'Run The Jewels 3')).toBe(0)
    expect(titleFit('Thriller 25', 'Thriller 40')).toBe(0)
  })
})

describe('findAppleMusicAlbum, when the first search misses', () => {
  it('tries the title alone, then the artist\'s album list', async () => {
    const calls: string[] = []
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(url)
      if (url.includes('entity=musicArtist')) return json({ results: [{ artistId: 7, artistName: 'Beastie Boys' }, { artistId: 8, artistName: 'Beastie Boys Tribute' }] })
      if (url.includes('/lookup')) return json({ results: [
        { wrapperType: 'artist', artistName: 'Beastie Boys' },
        { wrapperType: 'collection', artistName: 'Beastie Boys', collectionName: 'Hello Nasty (Remastered)', collectionViewUrl: 'https://music.apple.com/ca/album/hello-nasty/3' },
      ] })
      return json({ results: [] })
    })
    expect(await findAppleMusicAlbum('Beastie Boys', 'Hello Nasty', fetchImpl as unknown as typeof fetch)).toEqual({
      url: 'https://music.apple.com/ca/album/hello-nasty/3', exact: true,
    })
    expect(calls).toHaveLength(4)
    expect(calls[1]).toContain('attribute=albumTerm')
    // Only the artist that is the record's is looked up.
    expect(calls[3]).toContain('lookup?id=7')
  })

  it('stops at the first search that finds it, and at the first failure', async () => {
    const found = vi.fn(async () => json({ results: [{ artistName: 'Portishead', collectionName: 'Dummy', collectionViewUrl: 'https://music.apple.com/ca/album/dummy/1' }] }))
    await findAppleMusicAlbum('Portishead', 'Dummy', found as unknown as typeof fetch)
    expect(found).toHaveBeenCalledTimes(1)
    const limited = vi.fn(async () => new Response('', { status: 429 }))
    expect((await findAppleMusicAlbum('Portishead', 'Dummy', limited as unknown as typeof fetch)).exact).toBe(false)
    expect(limited).toHaveBeenCalledTimes(1)
  })
})
