import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { DiscogsError, fetchCollection, planSync, toColumns, type ExistingRecord } from '@/lib/discogsSync'
import type { SyncResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const noStore = { 'Cache-Control': 'private, no-store' }
const BATCH_SIZE = 500

/**
 * A sync that would remove more than this share of the synced records is
 * held back: an empty or truncated answer from Discogs must not wipe the list.
 */
const MAX_REMOVE_SHARE = 0.5
const MIN_REMOVALS_TO_GUARD = 5

/**
 * POST /api/records/sync: copies the token owner's Discogs collection into
 * the signed-in user's records. Adds new copies, refreshes linked ones, links
 * matching CSV imports, and removes records whose copy left the collection.
 * Purchase prices are kept, since Discogs does not have them.
 *
 * Body (optional): { "confirmRemovals": true } to apply a large removal the
 * guard held back.
 */
export async function POST(request: Request) {
  const token = process.env.DISCOGS_TOKEN?.trim()
  if (!token) {
    return NextResponse.json({ error: 'Syncing needs DISCOGS_TOKEN set on the server.' }, { status: 501, headers: noStore })
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  }
  // The token is the owner's; nobody else may copy their collection.
  const owner = process.env.MCP_OWNER_USER_ID?.trim()
  if (owner && owner !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: noStore })
  }

  const body = (await request.json().catch(() => ({}))) as { confirmRemovals?: boolean }

  let collection
  try {
    collection = await fetchCollection(token)
  } catch (err) {
    const message = err instanceof DiscogsError || err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 502, headers: noStore })
  }

  const existing: ExistingRecord[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('records')
      .select('id, discogs_instance_id, discogs_release_id')
      .range(from, from + 999)
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: noStore })
    existing.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }

  const plan = planSync(existing, collection.items.map(i => ({ instanceId: i.instance_id, releaseId: i.id })))
  const syncedBefore = existing.filter(r => r.discogs_instance_id !== null).length
  const removalHeld =
    !body.confirmRemovals &&
    plan.remove.length >= MIN_REMOVALS_TO_GUARD &&
    plan.remove.length > syncedBefore * MAX_REMOVE_SHARE

  const now = new Date()
  const columns = new Map(collection.items.map(i => [i.instance_id, toColumns(i, collection, now)]))

  // Link CSV imports to their Discogs copy first, so the upsert below finds them.
  for (const { id, instanceId } of plan.adopt) {
    const { error } = await supabase.from('records').update({ discogs_instance_id: instanceId }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: noStore })
  }

  const rows = [...columns.values()].map(c => ({ ...c, user_id: user.id, updated_at: now.toISOString() }))
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const { error } = await supabase
      .from('records')
      .upsert(rows.slice(i, i + BATCH_SIZE), { onConflict: 'user_id,discogs_instance_id' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: noStore })
  }

  if (!removalHeld && plan.remove.length > 0) {
    for (let i = 0; i < plan.remove.length; i += BATCH_SIZE) {
      const { error } = await supabase.from('records').delete().in('id', plan.remove.slice(i, i + BATCH_SIZE))
      if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: noStore })
    }
  }

  const result: SyncResponse = {
    username: collection.username,
    total: collection.items.length,
    added: plan.insert.length,
    linked: plan.adopt.length,
    updated: plan.update.length,
    removed: removalHeld ? 0 : plan.remove.length,
    removalHeld: removalHeld ? plan.remove.length : undefined,
  }
  return NextResponse.json(result, { headers: noStore })
}
