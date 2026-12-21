'use client'

import { Music, Search } from 'lucide-react'
import type { RecordTrack } from '@/lib/types'
import { cn } from '@/lib/utils'

export interface TrackGroup {
  label?: string
  tracks: Extract<RecordTrack, { heading?: false }>[]
}

/**
 * Groups tracks under Discogs' own headings where it has them, else by side
 * (A1, A2, B1… become Side A, Side B). Numbered tracks stay in one group.
 */
export function groupTracks(list: RecordTrack[]): TrackGroup[] {
  const hasHeadings = list.some(t => t.heading)
  const groups: TrackGroup[] = []
  for (const t of list) {
    if (t.heading) {
      groups.push({ label: t.title, tracks: [] })
      continue
    }
    let label: string | undefined
    if (!hasHeadings) {
      const side = t.position?.match(/^([A-Z]{1,2})\d*(?:[.\-]?\w*)?$/)?.[1]
      label = side ? `Side ${side}` : undefined
    }
    const last = groups[groups.length - 1]
    if (last && (hasHeadings || last.label === label)) last.tracks.push(t)
    else groups.push({ label, tracks: [t] })
  }
  return groups.filter(g => g.tracks.length > 0)
}

/** The tracklist, by side. `dark` is for Now Playing's dark background. */
export function Tracklist({ tracks, dark, oneColumn }: { tracks: RecordTrack[]; dark?: boolean; oneColumn?: boolean }) {
  const groups = groupTracks(tracks)
  if (groups.length === 0) return null
  const muted = dark ? 'text-white/45' : 'text-[var(--text-tertiary)]'
  const main = dark ? 'text-white/85' : 'text-[var(--text-secondary)]'
  return (
    <div className={cn('text-[12px] gap-8', !oneColumn && 'sm:columns-2')}>
      {groups.map((g, i) => (
        <section key={i} className="break-inside-avoid mb-4">
          {g.label && (
            <h4 className={cn('text-[10px] uppercase tracking-[0.2em] mb-1.5', muted)}>{g.label}</h4>
          )}
          <ol className="space-y-1">
            {g.tracks.map((t, j) => (
              <li key={j} className="flex gap-3">
                {t.position && <span className={cn('w-7 shrink-0 tabular-nums', muted)}>{t.position}</span>}
                <span className={cn('flex-1 min-w-0', main)}>{t.title}</span>
                {t.duration && <span className={cn('shrink-0 tabular-nums', muted)}>{t.duration}</span>}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

export function Tags({ tags, dark }: { tags: string[]; dark?: boolean }) {
  if (tags.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1.5">
      {tags.map(t => (
        <li
          key={t}
          className={cn(
            'px-2 py-0.5 text-[11px] border',
            dark ? 'border-white/25 text-white/75' : 'border-[var(--border)] text-[var(--text-secondary)]',
          )}
        >
          {t}
        </li>
      ))}
    </ul>
  )
}

/**
 * Opens the album on Apple Music, or a search there when the album itself was
 * not found. Without a url it is a dimmed placeholder of the same size, so
 * nothing moves when the link arrives.
 */
export function AppleMusicLink({ url, exact, dark }: { url?: string; exact: boolean; dark?: boolean }) {
  const look = cn(
    'flex items-center gap-1.5 transition-colors',
    dark
      ? 'px-4 py-2 border border-white/30 text-[11px] uppercase tracking-[0.15em] text-white/80 hover:text-white hover:border-white/60'
      : 'text-[12px] text-[var(--accent)] hover:underline',
  )
  const size = dark ? 14 : 12
  if (!url) {
    return (
      <span className={cn(look, 'opacity-40 pointer-events-none')} aria-hidden>
        <Music size={size} /> Apple Music
      </span>
    )
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={exact ? 'Open this album in Apple Music' : 'The album was not found exactly; this searches Apple Music'}
      aria-label={exact ? 'Open in Apple Music' : 'Search Apple Music'}
      className={look}
    >
      {exact ? <Music size={size} /> : <Search size={size} />} Apple Music
    </a>
  )
}
