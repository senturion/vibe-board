import { describe, expect, it } from 'vitest'
import {
  cleanArtist,
  newRecordsOnly,
  parseCollectionCsv,
  parseCsv,
  RecordImportError,
  searchRecords,
  sortRecords,
} from '../records'
import type { VinylRecord } from '../types'

const HEADER =
  'Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added,Collection Media Condition,Collection Sleeve Condition,Collection Notes,Plastic Lists,Plastic Purchase Price,Plastic Purchase Currency'

const SAMPLE = [
  HEADER,
  '"XL1166LPX, XL1166LPX_2",Radiohead,Kid A Mnesia,XL Recordings,"LP, Album, RE, Comp, All Media, Dlx, Ltd, Cream",,2021,21254395,Uncategorized,2026-12-18 16:51:55,,,,,,',
  '190296159305,AIR,Moon Safari,Parlophone,"LP, Album, Club, RE, RM, Blue / Turquoise Galaxy [""Sea of Tranquility""], 180g, Gatefold",,2023,26016160,Trip hop,2026-12-13 17:56:42,,,,,,',
  '828 522-1,Portishead,Dummy,Go! Beat,"LP, Album",4,1994,22840,Trip hop,2026-12-13 18:05:58,Very Good Plus (VG+),Near Mint (NM or M-),"Has a ""hype"" sticker",,24.99,CAD',
  '8122-79865-0,The Doors,The Doors,Elektra / Rhino Vinyl,"LP, Album, RE, 180 Gram",0,0,2548932,Rock,2026-12-12 08:58:05,,,,,,',
  ',,,,,,,,,,,,,,,',
].join('\r\n')

function record(overrides: Partial<VinylRecord>): VinylRecord {
  return { id: Math.random().toString(36), artist: 'A', title: 'T', addedAt: 0, ...overrides }
}

describe('parseCsv', () => {
  it('handles quoted commas, doubled quotes and newlines inside quotes', () => {
    expect(parseCsv('a,"b, c","say ""hi""","line\nbreak"\n1,2,3,4')).toEqual([
      ['a', 'b, c', 'say "hi"', 'line\nbreak'],
      ['1', '2', '3', '4'],
    ])
  })

  it('drops a byte order mark and blank lines', () => {
    expect(parseCsv('\uFEFFa,b\n\n1,2\n')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('parseCollectionCsv', () => {
  const records = parseCollectionCsv(SAMPLE, 123)

  it('reads every row with an artist and title', () => {
    expect(records.map(r => r.title)).toEqual(['Kid A Mnesia', 'Moon Safari', 'Dummy', 'The Doors'])
  })

  it('maps the columns', () => {
    expect(records[2]).toEqual({
      artist: 'Portishead',
      title: 'Dummy',
      label: 'Go! Beat',
      catalogNumber: '828 522-1',
      format: 'LP, Album',
      rating: 4,
      released: 1994,
      folder: 'Trip hop',
      discogsReleaseId: 22840,
      mediaCondition: 'Very Good Plus (VG+)',
      sleeveCondition: 'Near Mint (NM or M-)',
      notes: 'Has a "hype" sticker',
      purchasePrice: 24.99,
      purchaseCurrency: 'CAD',
      addedAt: new Date('2026-12-13T18:05:58').getTime(),
    })
  })

  it('keeps quoted catalogue numbers and formats whole', () => {
    expect(records[0].catalogNumber).toBe('XL1166LPX, XL1166LPX_2')
    expect(records[1].format).toContain('["Sea of Tranquility"]')
  })

  it('treats Uncategorized, a 0 rating and a 0 year as empty', () => {
    expect(records[0].folder).toBeUndefined()
    expect(records[3].rating).toBeUndefined()
    expect(records[3].released).toBeUndefined()
  })

  it('rejects a file without Artist and Title columns', () => {
    expect(() => parseCollectionCsv('name,email\nx,y')).toThrow(RecordImportError)
  })

  it('uses now when Date Added is missing', () => {
    expect(parseCollectionCsv('Artist,Title\nNas,Illmatic', 123)[0].addedAt).toBe(123)
  })
})

describe('cleanArtist', () => {
  it('drops the Discogs disambiguation number', () => {
    expect(cleanArtist('Prince (2)')).toBe('Prince')
    expect(cleanArtist('Run The Jewels')).toBe('Run The Jewels')
  })
})

describe('newRecordsOnly', () => {
  it('skips records already owned and duplicates within the file', () => {
    const existing = [record({ discogsReleaseId: 1 }), record({ artist: 'Nas', title: 'Illmatic' })]
    const incoming = [
      { artist: 'X', title: 'Y', discogsReleaseId: 1, addedAt: 0 },
      { artist: 'nas', title: 'illmatic', addedAt: 0 },
      { artist: 'X', title: 'Z', discogsReleaseId: 2, addedAt: 0 },
      { artist: 'X', title: 'Z', discogsReleaseId: 2, addedAt: 0 },
    ]
    expect(newRecordsOnly(incoming, existing).map(r => r.discogsReleaseId)).toEqual([2])
  })
})

describe('searchRecords', () => {
  const collection = [
    record({ artist: 'Beastie Boys', title: 'Hello Nasty', format: 'LP, Album, RE, RM, 180 Gram', released: 2009 }),
    record({ artist: 'Beastie Boys', title: 'The Mix-Up', format: 'LP, Album' }),
    record({ artist: 'Björk', title: 'Debut', catalogNumber: 'TPLP31' }),
  ]

  it('needs every word to match, in any field', () => {
    expect(searchRecords(collection, 'beastie 180').map(r => r.title)).toEqual(['Hello Nasty'])
    expect(searchRecords(collection, 'tplp31').map(r => r.title)).toEqual(['Debut'])
    expect(searchRecords(collection, '2009').map(r => r.title)).toEqual(['Hello Nasty'])
  })

  it('ignores case and accents', () => {
    expect(searchRecords(collection, 'BJORK').map(r => r.title)).toEqual(['Debut'])
  })

  it('returns everything for an empty query', () => {
    expect(searchRecords(collection, '  ')).toHaveLength(3)
  })
})

describe('sortRecords', () => {
  const collection = [
    record({ artist: 'Radiohead', title: 'OK Computer', released: 2017, addedAt: 3 }),
    record({ artist: 'The Doors', title: 'The Doors', addedAt: 1 }),
    record({ artist: 'Radiohead', title: 'In Rainbows', released: 2007, addedAt: 2 }),
  ]

  it('sorts by artist ignoring a leading "The", then by year', () => {
    expect(sortRecords(collection, 'artist').map(r => r.title)).toEqual(['The Doors', 'In Rainbows', 'OK Computer'])
  })

  it('puts unknown years last', () => {
    expect(sortRecords(collection, 'released').map(r => r.title)).toEqual(['In Rainbows', 'OK Computer', 'The Doors'])
  })

  it('sorts recently added first', () => {
    expect(sortRecords(collection, 'added').map(r => r.addedAt)).toEqual([3, 2, 1])
  })
})
