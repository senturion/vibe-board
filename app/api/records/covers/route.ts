import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { lookupCover } from '@/lib/discogs'
import type { CoversResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const noStore = { 'Cache-Control': 'private, no-store' }

// Discogs allows 60 authenticated requests a minute. A small batch keeps each
// call short; the browser calls again until nothing is left.
const BATCH_SIZE = 10
// Leave a little of the minute's allowance for anything else using the token.
const MIN_REMAINING = 3

/**
 * POST /api/records/covers: looks up cover art on Discogs for the next few of
 * the signed-in user's records that have a Discogs release and have not been
 * looked up yet. Row-level security limits every query to their own records.
 */
export async function POST() {
  const token = process.env.DISCOGS_TOKEN?.trim()
  if (!token) {
    return NextResponse.json(
      { error: 'Cover art needs DISCOGS_TOKEN set on the server.' },
      { status: 501, headers: noStore },
    )
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  }

  const { data: batch, error } = await supabase
    .from('records')
    .select('id, discogs_release_id')
    .not('discogs_release_id', 'is', null)
    .is('cover_checked_at', null)
    .order('added_at', { ascending: false })
    .limit(BATCH_SIZE)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: noStore })
  }

  const updated: CoversResponse['updated'] = []
  let retryAfterSeconds: number | undefined

  for (const row of batch ?? []) {
    const { lookup, rateLimitRemaining } = await lookupCover(row.discogs_release_id!, token)

    if (lookup.kind === 'rate-limited') {
      retryAfterSeconds = lookup.retryAfterSeconds
      break
    }
    if (lookup.kind === 'error') {
      // Leave the record to be tried again later; stop so one bad token or
      // outage does not spend the whole batch.
      return NextResponse.json({ error: lookup.message, updated }, { status: 502, headers: noStore })
    }

    const values = {
      cover_url: lookup.kind === 'found' ? lookup.cover.coverUrl : null,
      cover_thumb_url: lookup.kind === 'found' ? lookup.cover.thumbUrl : null,
      cover_checked_at: new Date().toISOString(),
    }
    const { error: updateError } = await supabase.from('records').update(values).eq('id', row.id)
    if (updateError) {
      return NextResponse.json({ error: updateError.message, updated }, { status: 500, headers: noStore })
    }
    updated.push({
      id: row.id,
      coverUrl: values.cover_url,
      coverThumbUrl: values.cover_thumb_url,
      coverCheckedAt: values.cover_checked_at,
    })

    if (rateLimitRemaining !== undefined && rateLimitRemaining < MIN_REMAINING) {
      retryAfterSeconds = 60
      break
    }
  }

  const { count } = await supabase
    .from('records')
    .select('id', { count: 'exact', head: true })
    .not('discogs_release_id', 'is', null)
    .is('cover_checked_at', null)

  const body: CoversResponse = { updated, pending: count ?? 0, retryAfterSeconds }
  return NextResponse.json(body, { headers: noStore })
}
