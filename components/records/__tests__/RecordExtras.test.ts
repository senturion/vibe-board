import { describe, expect, it } from 'vitest'
import { groupTracks } from '../RecordExtras'

describe('groupTracks', () => {
  it('groups vinyl positions by side', () => {
    const groups = groupTracks([
      { position: 'A1', title: 'One' }, { position: 'A2', title: 'Two' },
      { position: 'B1', title: 'Three' },
    ])
    expect(groups.map(g => [g.label, g.tracks.length])).toEqual([['Side A', 2], ['Side B', 1]])
  })

  it('uses Discogs headings when there are any', () => {
    const groups = groupTracks([
      { heading: true, title: 'Disc 1' }, { position: '1', title: 'One' }, { position: '2', title: 'Two' },
      { heading: true, title: 'Disc 2' }, { position: '1', title: 'Three' },
    ])
    expect(groups.map(g => [g.label, g.tracks.length])).toEqual([['Disc 1', 2], ['Disc 2', 1]])
  })

  it('keeps numbered tracks in one group', () => {
    expect(groupTracks([{ position: '1', title: 'One' }, { position: '2', title: 'Two' }]))
      .toEqual([{ label: undefined, tracks: [{ position: '1', title: 'One' }, { position: '2', title: 'Two' }] }])
  })
})
