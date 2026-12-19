import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { DiscogsError } from '@/lib/discogsSync'
import { mapRecord } from '@/lib/records'
import {
  changedColumns,
  recordEditSchema,
  RELEASE_FIELDS,
  saveToDiscogs,
  splitDiscogsColumns,
} from '@/lib/recordEdit'
import type { Database } from '@/lib/supabase/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const noStore = { 'Cache-Control': 'private, no-store' }
type RecordRow = Database['public']['Tables']['records']['Row']

const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore })

/**
 * PATCH /api/records/:id: edits one record. For a record synced from
 * Discogs, rating, folder, conditions and notes are saved to Discogs first;
 * if Discogs refuses, only what it accepted is saved here. Purchase price is
 * saved here only. Answers with the updated record.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return fail('Unauthorized', 401)

  const parsed = recordEditSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid edit.', 400)
  const edit = parsed.data

  const { data: row, error: readError } = await supabase.from('records').select('*').eq('id', id).maybeSingle()
  if (readError) return fail(readError.message, 500)
  if (!row) return fail('Record not found.', 404)
  const current = row as RecordRow

  const synced = current.discogs_instance_id !== null && current.discogs_release_id !== null
  if (synced && RELEASE_FIELDS.some(f => edit[f] !== undefined)) {
    return fail('Artist, title, label, catalogue number, format and year come from Discogs for this record. Edit the release on Discogs instead.', 400)
  }

  const changes = changedColumns(edit, current)
  let update = changes
  let discogsError: DiscogsError | undefined

  if (synced) {
    const { discogs, local } = splitDiscogsColumns(changes)
    if (Object.keys(discogs).length > 0) {
      const token = process.env.DISCOGS_TOKEN?.trim()
      if (!token) return fail('Saving to Discogs needs DISCOGS_TOKEN set on the server.', 501)
      const owner = process.env.MCP_OWNER_USER_ID?.trim()
      if (owner && owner !== user.id) return fail('Forbidden', 403)
      try {
        const result = await saveToDiscogs({
          token,
          releaseId: current.discogs_release_id!,
          instanceId: current.discogs_instance_id!,
          columns: discogs,
        })
        update = { ...local, ...result.applied }
        discogsError = result.error
      } catch (err) {
        // Nothing reached Discogs: save nothing here either.
        if (err instanceof DiscogsError) return fail(err.message, err.status === 400 || err.status === 404 ? err.status : 502)
        return fail(err instanceof Error ? err.message : String(err), 502)
      }
    }
  }

  let saved = current
  if (Object.keys(update).length > 0) {
    const { data, error } = await supabase
      .from('records')
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single()
    if (error) return fail(error.message, 500)
    saved = data as RecordRow
  }

  if (discogsError) {
    return NextResponse.json(
      { error: `Discogs refused part of the edit: ${discogsError.message}`, record: mapRecord(saved) },
      { status: 502, headers: noStore },
    )
  }
  return NextResponse.json({ record: mapRecord(saved) }, { headers: noStore })
}
