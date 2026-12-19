'use client'

import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/contexts/AuthContext'
import type { NewVinylRecord, VinylRecord } from '@/lib/types'
import type { Database } from '@/lib/supabase/types'
import { newRecordsOnly } from '@/lib/records'
import { notifyError } from '@/lib/notify'

type RecordRow = Database['public']['Tables']['records']['Row']
type RecordInsert = Database['public']['Tables']['records']['Insert']

export const recordsQueryKey = (userId: string | undefined) => ['records', userId ?? 'signed-out'] as const

const PAGE_SIZE = 1000
const BATCH_SIZE = 500

export function mapRecord(r: RecordRow): VinylRecord {
  return {
    id: r.id,
    artist: r.artist,
    title: r.title,
    label: r.label ?? undefined,
    catalogNumber: r.catalog_number ?? undefined,
    format: r.format ?? undefined,
    released: r.released ?? undefined,
    folder: r.folder ?? undefined,
    discogsReleaseId: r.discogs_release_id ?? undefined,
    mediaCondition: r.media_condition ?? undefined,
    sleeveCondition: r.sleeve_condition ?? undefined,
    notes: r.notes ?? undefined,
    rating: r.rating ?? undefined,
    purchasePrice: r.purchase_price ?? undefined,
    purchaseCurrency: r.purchase_currency ?? undefined,
    addedAt: new Date(r.added_at).getTime(),
  }
}

function toInsert(userId: string, r: NewVinylRecord): RecordInsert {
  return {
    user_id: userId,
    artist: r.artist,
    title: r.title,
    label: r.label ?? null,
    catalog_number: r.catalogNumber ?? null,
    format: r.format ?? null,
    released: r.released ?? null,
    folder: r.folder ?? null,
    discogs_release_id: r.discogsReleaseId ?? null,
    media_condition: r.mediaCondition ?? null,
    sleeve_condition: r.sleeveCondition ?? null,
    notes: r.notes ?? null,
    rating: r.rating ?? null,
    purchase_price: r.purchasePrice ?? null,
    purchase_currency: r.purchaseCurrency ?? null,
    added_at: new Date(r.addedAt).toISOString(),
  }
}

export interface ImportResult {
  added: number
  skipped: number
}

/** The vinyl collection, with import and delete. */
export function useRecords() {
  const { user } = useAuth()
  const supabase = createClient()
  const queryClient = useQueryClient()
  const userId = user?.id
  const queryKey = useMemo(() => recordsQueryKey(userId), [userId])

  const query = useQuery({
    queryKey,
    enabled: !!user,
    queryFn: async (): Promise<VinylRecord[]> => {
      const rows: RecordRow[] = []
      // Supabase returns at most 1000 rows per request.
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from('records')
          .select('*')
          .order('added_at', { ascending: false })
          .range(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(error.message)
        rows.push(...((data ?? []) as RecordRow[]))
        if (!data || data.length < PAGE_SIZE) break
      }
      return rows.map(mapRecord)
    },
  })

  const records = useMemo(() => query.data ?? [], [query.data])

  /** Adds the records not already in the collection. Throws if saving fails. */
  const importRecords = useCallback(async (incoming: NewVinylRecord[]): Promise<ImportResult> => {
    if (!user) throw new Error('Sign in to import records.')
    const fresh = newRecordsOnly(incoming, records)
    const saved: VinylRecord[] = []
    try {
      for (let i = 0; i < fresh.length; i += BATCH_SIZE) {
        const batch = fresh.slice(i, i + BATCH_SIZE).map(r => toInsert(user.id, r))
        const { data, error } = await supabase.from('records').insert(batch).select()
        if (error) throw new Error(error.message)
        saved.push(...((data ?? []) as RecordRow[]).map(mapRecord))
      }
    } finally {
      // Show whatever was saved, even if a later batch failed.
      if (saved.length > 0) {
        queryClient.setQueryData<VinylRecord[]>(queryKey, prev => [...saved, ...(prev ?? [])])
      }
    }
    return { added: saved.length, skipped: incoming.length - fresh.length }
  }, [user, supabase, records, queryClient, queryKey])

  const deleteRecord = useCallback(async (id: string) => {
    const previous = queryClient.getQueryData<VinylRecord[]>(queryKey)
    queryClient.setQueryData<VinylRecord[]>(queryKey, prev => (prev ?? []).filter(r => r.id !== id))
    const { error } = await supabase.from('records').delete().eq('id', id)
    if (error) {
      queryClient.setQueryData(queryKey, previous)
      notifyError(`Could not delete the record: ${error.message}`)
    }
  }, [supabase, queryClient, queryKey])

  return {
    records,
    loading: query.isPending && !!user,
    error: query.error ? query.error.message : null,
    importRecords,
    deleteRecord,
  }
}
