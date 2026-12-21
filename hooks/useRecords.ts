'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/contexts/AuthContext'
import type { CoversResponse, NewVinylRecord, RecordEdit, RecordEditOptions, RecordExtraDetails, SyncResponse, VinylRecord } from '@/lib/types'
import type { Database } from '@/lib/supabase/types'
import { mapRecord, newRecordsOnly } from '@/lib/records'
import { notifyError } from '@/lib/notify'

type RecordRow = Database['public']['Tables']['records']['Row']
type RecordInsert = Database['public']['Tables']['records']['Insert']

export const recordsQueryKey = (userId: string | undefined) => ['records', userId ?? 'signed-out'] as const

const PAGE_SIZE = 1000
const BATCH_SIZE = 500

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

export type CoverStatus =
  | { state: 'idle' }
  | { state: 'running'; pending?: number }
  | { state: 'waiting'; pending: number; seconds: number }
  | { state: 'no-token' }
  | { state: 'error'; message: string }

/** Records that have a Discogs release and have not been looked up yet. */
export function needsCover(r: VinylRecord): boolean {
  return r.discogsReleaseId !== undefined && r.coverCheckedAt === undefined
}

// One lookup at a time across the app, however many components ask.
let coverRunActive = false

export type SyncStatus =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done'; result: SyncResponse }
  | { state: 'no-token' }
  | { state: 'error'; message: string }

let syncRunActive = false
// Sync automatically once per app session, on the first visit to Records.
let autoSyncDone = false

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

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

  /**
   * Saves an edit through the server, which writes synced records to Discogs
   * first. Throws with the reason if anything was not saved; whatever was
   * saved still shows.
   */
  const updateRecord = useCallback(async (id: string, edit: RecordEdit): Promise<VinylRecord> => {
    const res = await fetch(`/api/records/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(edit),
    })
    const body = (await res.json().catch(() => ({}))) as { record?: VinylRecord; error?: string }
    if (body.record) {
      const saved = body.record
      queryClient.setQueryData<VinylRecord[]>(queryKey, prev => (prev ?? []).map(r => (r.id === saved.id ? saved : r)))
    }
    if (!res.ok || !body.record) throw new Error(body.error ?? `The server answered ${res.status}.`)
    return body.record
  }, [queryClient, queryKey])

  const [coverStatus, setCoverStatus] = useState<CoverStatus>({ state: 'idle' })

  /**
   * Asks the server to look up cover art on Discogs, batch by batch, until
   * every record with a release has been tried. Waits when Discogs asks it to.
   */
  const fetchCovers = useCallback(async () => {
    if (coverRunActive) return
    coverRunActive = true
    try {
      setCoverStatus({ state: 'running' })
      for (;;) {
        const res = await fetch('/api/records/covers', { method: 'POST', cache: 'no-store' })
        const body = (await res.json().catch(() => ({}))) as Partial<CoversResponse> & { error?: string }

        if (body.updated?.length) {
          const byId = new Map(body.updated.map(u => [u.id, u]))
          queryClient.setQueryData<VinylRecord[]>(queryKey, prev => (prev ?? []).map(r => {
            const u = byId.get(r.id)
            return u
              ? {
                  ...r,
                  coverUrl: u.coverUrl ?? undefined,
                  coverThumbUrl: u.coverThumbUrl ?? undefined,
                  coverCheckedAt: new Date(u.coverCheckedAt).getTime(),
                }
              : r
          }))
        }

        if (res.status === 501) {
          setCoverStatus({ state: 'no-token' })
          return
        }
        if (!res.ok) {
          setCoverStatus({ state: 'error', message: body.error ?? `The server answered ${res.status}.` })
          return
        }
        const pending = body.pending ?? 0
        if (pending === 0) {
          setCoverStatus({ state: 'idle' })
          return
        }
        if (body.retryAfterSeconds) {
          setCoverStatus({ state: 'waiting', pending, seconds: body.retryAfterSeconds })
          await sleep(body.retryAfterSeconds * 1000)
        } else if (!body.updated?.length) {
          // No progress and no reason given: stop rather than loop forever.
          setCoverStatus({ state: 'error', message: 'Cover lookup made no progress.' })
          return
        }
        setCoverStatus({ state: 'running', pending })
      }
    } catch (err) {
      setCoverStatus({ state: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      coverRunActive = false
    }
  }, [queryClient, queryKey])

  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ state: 'idle' })

  /**
   * Copies the Discogs collection into the records table. Pass
   * confirmRemovals to apply a large removal the server held back.
   */
  const syncFromDiscogs = useCallback(async (options: { confirmRemovals?: boolean } = {}) => {
    if (syncRunActive) return
    syncRunActive = true
    setSyncStatus({ state: 'running' })
    try {
      const res = await fetch('/api/records/sync', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmRemovals: !!options.confirmRemovals }),
      })
      const body = (await res.json().catch(() => ({}))) as Partial<SyncResponse> & { error?: string }
      if (res.status === 501) {
        setSyncStatus({ state: 'no-token' })
        return
      }
      if (!res.ok) {
        setSyncStatus({ state: 'error', message: body.error ?? `The server answered ${res.status}.` })
        return
      }
      setSyncStatus({ state: 'done', result: body as SyncResponse })
      await queryClient.invalidateQueries({ queryKey })
    } catch (err) {
      setSyncStatus({ state: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      syncRunActive = false
    }
  }, [queryClient, queryKey])

  const autoSync = useCallback(() => {
    if (autoSyncDone || !user) return
    autoSyncDone = true
    void syncFromDiscogs()
  }, [user, syncFromDiscogs])

  return {
    records,
    syncStatus,
    syncFromDiscogs,
    autoSync,
    coverStatus,
    fetchCovers,
    loading: query.isPending && !!user,
    error: query.error ? query.error.message : null,
    importRecords,
    deleteRecord,
    updateRecord,
  }
}

/**
 * Folder and condition choices from the Discogs account, for editing synced
 * records. Null data with an error message when they cannot be had; the form
 * then takes free text.
 */
export function useRecordEditOptions(enabled: boolean) {
  return useQuery({
    queryKey: ['records', 'edit-options'],
    enabled,
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: async (): Promise<RecordEditOptions> => {
      const res = await fetch('/api/records/edit-options', { cache: 'no-store' })
      const body = (await res.json().catch(() => ({}))) as Partial<RecordEditOptions> & { error?: string }
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`)
      return body as RecordEditOptions
    },
  })
}

// Details kept in the browser, so a record opened before shows them at once.
// The version changes when the server's answer does (a better Apple Music match).
const DETAILS_VERSION = 2
const DETAILS_STORE = `record-details:v${DETAILS_VERSION}:`
const DETAILS_MAX_AGE = 7 * 24 * 60 * 60 * 1000

function readStoredDetails(id: string): { data: RecordExtraDetails; at: number } | undefined {
  try {
    const raw = window.localStorage.getItem(DETAILS_STORE + id)
    if (!raw) return undefined
    const stored = JSON.parse(raw) as { data: RecordExtraDetails; at: number }
    return Date.now() - stored.at < DETAILS_MAX_AGE ? stored : undefined
  } catch {
    return undefined
  }
}

function storeDetails(id: string, data: RecordExtraDetails) {
  try {
    window.localStorage.setItem(DETAILS_STORE + id, JSON.stringify({ data, at: Date.now() }))
  } catch {
    // Storage full or blocked: the details still show, they are just fetched again next time.
  }
}

/** The query for one record's details, shared by the record window, Now Playing and prefetching. */
export function recordDetailsQuery(id: string) {
  return {
    queryKey: ['records', 'details', id] as const,
    staleTime: DETAILS_MAX_AGE,
    retry: 1,
    queryFn: async (): Promise<RecordExtraDetails> => {
      const res = await fetch(`/api/records/${encodeURIComponent(id)}/details?v=${DETAILS_VERSION}`)
      const body = (await res.json().catch(() => ({}))) as Partial<RecordExtraDetails> & { error?: string }
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`)
      const details = body as RecordExtraDetails
      // Only a full answer is kept between visits; a miss may have been Apple's rate limit.
      if (details.appleMusicExact && details.tracklist) storeDetails(id, details)
      return details
    },
    initialData: () => (typeof window === 'undefined' ? undefined : readStoredDetails(id)?.data),
    initialDataUpdatedAt: () => (typeof window === 'undefined' ? undefined : readStoredDetails(id)?.at),
  }
}

/** Tracklist, genres and an Apple Music link for one record, loaded when it is opened. */
export function useRecordExtraDetails(id: string | undefined) {
  return useQuery({ ...recordDetailsQuery(id ?? ''), enabled: !!id })
}

/**
 * Starts loading a record's details before it is opened: `start` when the
 * pointer reaches its cover, `cancel` when it leaves. Only a pointer that
 * rests a moment loads anything, so sweeping across the wall does not send
 * a burst of requests to Discogs and Apple, which both limit them.
 */
export function usePrefetchRecordDetails(delayMs = 200) {
  const queryClient = useQueryClient()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const cancel = useCallback(() => clearTimeout(timer.current), [])
  const start = useCallback((id: string) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void queryClient.prefetchQuery(recordDetailsQuery(id)) }, delayMs)
  }, [queryClient, delayMs])
  return { start, cancel }
}
