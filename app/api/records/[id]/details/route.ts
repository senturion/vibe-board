import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { describeAppleLookup, describeDiscogsLookup, findAppleMusicAlbum, lookupDiscogsDetails } from '@/lib/releaseDetails'
import type { RecordExtraDetails } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

/**
 * GET /api/records/:id/details: genres, styles, country, original year and
 * tracklist from Discogs (when the record has a release and the server has
 * DISCOGS_TOKEN), and an Apple Music link. Parts that cannot be read are
 * left out rather than failing the whole answer.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } })
  }

  const { data: row, error } = await supabase
    .from('records')
    .select('artist, title, discogs_release_id')
    .eq('id', id)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: { 'Cache-Control': 'private, no-store' } })
  if (!row) return NextResponse.json({ error: 'Record not found.' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

  const token = process.env.DISCOGS_TOKEN?.trim()
  const [discogsLookup, apple] = await Promise.all([
    lookupDiscogsDetails(row.discogs_release_id, token),
    findAppleMusicAlbum(row.artist, row.title),
  ])
  const discogs = discogsLookup.details

  // One line per lookup, so the Vercel logs show what came back and why anything is missing.
  console.log(describeDiscogsLookup(row.artist, row.title, row.discogs_release_id, discogsLookup))
  console.log(describeAppleLookup(row.artist, row.title, apple))

  const details: RecordExtraDetails = {
    ...(discogs ?? {}),
    appleMusicUrl: apple.url,
    appleMusicExact: apple.exact,
  }
  // Release details rarely change; let the browser keep them for a day. An
  // answer with a part missing (Discogs failed, or Apple did not find the
  // album, perhaps only because of its rate limit) is tried again sooner.
  const complete = apple.exact && (discogs !== null || !token || !row.discogs_release_id)
  return NextResponse.json(details, { headers: { 'Cache-Control': complete ? 'private, max-age=86400' : 'private, max-age=600' } })
}
