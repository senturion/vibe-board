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
  mediaCondition?: string
  sleeveCondition?: string
  notes?: string
  rating?: number // 1-5
  purchasePrice?: number
  purchaseCurrency?: string
  addedAt: number
}

/** A record read from an import file, before it has an id. */
export type NewVinylRecord = Omit<VinylRecord, 'id'>

export type RecordSortBy = 'artist' | 'title' | 'released' | 'added'
