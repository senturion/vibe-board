import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { DiscogsError } from '@/lib/discogsSync'
import { editOptions, fetchEditContext } from '@/lib/recordEdit'

export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * GET /api/records/edit-options: the folders and condition choices of the
 * token owner's Discogs collection, for the edit form of synced records.
 */
export async function GET() {
  const token = process.env.DISCOGS_TOKEN?.trim()
  if (!token) {
    return NextResponse.json({ error: 'Editing synced records needs DISCOGS_TOKEN set on the server.' }, { status: 501, headers: noStore })
  }
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  const owner = process.env.MCP_OWNER_USER_ID?.trim()
  if (owner && owner !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: noStore })

  try {
    return NextResponse.json(editOptions(await fetchEditContext(token)), { headers: noStore })
  } catch (err) {
    const message = err instanceof DiscogsError || err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 502, headers: noStore })
  }
}
