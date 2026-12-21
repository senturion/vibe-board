/** One copy of a record in the collection. */
export interface VinylRecord {
  id: string
  artist: string
  title: string
  label?: string
  catalogNumber?: string
  format?: string
  released?: number
  folder?: string
  discogsReleaseId?: number
  /** This copy in the Discogs collection, once synced. */
  discogsInstanceId?: number
  mediaCondition?: string
  sleeveCondition?: string
  notes?: string
  rating?: number // 1-5
  purchasePrice?: number
  purchaseCurrency?: string
  /** Cover images on Discogs, full size and about 150px. */
  coverUrl?: string
  coverThumbUrl?: string
  /** When Discogs was last asked for the cover, found or not. */
  coverCheckedAt?: number
  addedAt: number
}

/** A record read from an import file, before it has an id. */
export type NewVinylRecord = Omit<VinylRecord, 'id'>

export type RecordSortBy = 'artist' | 'title' | 'released' | 'added'

/** Answer of POST /api/records/covers. */
export interface CoversResponse {
  updated: { id: string; coverUrl: string | null; coverThumbUrl: string | null; coverCheckedAt: string }[]
  /** Records still waiting for a lookup. */
  pending: number
  /** Set when Discogs asked us to slow down. */
  retryAfterSeconds?: number
}

/** Answer of POST /api/records/sync. */
export interface SyncResponse {
  /** The Discogs account synced from. */
  username: string
  /** Records in the Discogs collection. */
  total: number
  added: number
  /** CSV imports matched to their Discogs copy. */
  linked: number
  updated: number
  removed: number
  /** Removals held back because they were more than half the list. */
  removalHeld?: number
}

/** Changes to one record; a field left out stays as it is, null clears it. */
export interface RecordEdit {
  artist?: string
  title?: string
  label?: string | null
  catalogNumber?: string | null
  format?: string | null
  released?: number | null
  folder?: string | null
  /** 0 or null clears the rating. */
  rating?: number | null
  mediaCondition?: string | null
  sleeveCondition?: string | null
  notes?: string | null
  purchasePrice?: number | null
  purchaseCurrency?: string | null
}

/** Choices for editing synced records, from the owner's Discogs account. Null where Discogs takes free text. */
export interface RecordEditOptions {
  folders: string[]
  mediaConditions: string[] | null
  sleeveConditions: string[] | null
}

export type RecordTrack =
  | { heading: true; title: string }
  | { heading?: false; position?: string; title: string; duration?: string }

/** Details fetched when a record is opened. Each part is missing if its source could not be read. */
export interface RecordExtraDetails {
  genres?: string[]
  styles?: string[]
  country?: string
  /** Year of the first release of this album, from its Discogs master. */
  originalYear?: number
  tracklist?: RecordTrack[]
  community?: { have: number; want: number; rating?: { average: number; count: number } }
  appleMusicUrl: string
  /** False when the link is a search, not the album itself. */
  appleMusicExact: boolean
}
