'use client'

import { useEffect, useRef, useState } from 'react'
import { Disc3, Shuffle, X } from 'lucide-react'
import type { VinylRecord } from '@/lib/types'
import { useRecordExtraDetails } from '@/hooks/useRecords'
import { AppleMusicLink, Tags, Tracklist } from './RecordExtras'

/**
 * Full-screen view of the record on the turntable: the cover blurred behind
 * everything, the disc sliding out of its sleeve and turning. Keeps the
 * screen awake while open, where the browser allows it.
 */
export function NowPlaying({ record, onClose, onShuffle }: {
  record: VinylRecord
  onClose: () => void
  /** Plays another record at random; left out when there is none. */
  onShuffle?: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  useWakeLock()

  const cover = record.coverUrl ?? record.coverThumbUrl
  const { data: more, isPending } = useRecordExtraDetails(record.id)
  const original = more?.originalYear && record.released && more.originalYear < record.released
    ? `first released ${more.originalYear}`
    : undefined
  const meta = [record.released, original, record.label, more?.country].filter(Boolean).join(' · ')
  const tags = [...(more?.genres ?? []), ...(more?.styles ?? [])].filter((t, i, all) => all.indexOf(t) === i)
  const tracks = more?.tracklist ?? []

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Now playing: ${record.artist} – ${record.title}`}
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-black text-white animate-fade-in"
    >
      {/* The cover, blurred, as the room's light. */}
      {cover && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={cover}
          src={cover}
          alt=""
          aria-hidden
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover scale-125 blur-3xl opacity-70 animate-fade-in"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-black/35 to-black/75" aria-hidden />

      <div className="relative flex items-center justify-between px-4 sm:px-8 pt-4 sm:pt-6">
        <span className="text-[11px] uppercase tracking-[0.25em] text-white/60">Now playing</span>
        <button
          ref={closeRef}
          onClick={onClose}
          aria-label="Close"
          className="p-2 -mr-2 text-white/70 hover:text-white transition-colors"
        >
          <X size={22} />
        </button>
      </div>

      <div className="relative flex-1 flex items-center justify-center gap-16 px-4 min-h-0">
        <div className="flex flex-col items-center gap-8 sm:gap-10">
          <Turntable key={record.id} cover={cover} />

          <div className="text-center max-w-xl animate-fade-up" key={`text-${record.id}`}>
            <h2 className="text-2xl sm:text-3xl font-medium leading-tight">{record.title}</h2>
            <p className="mt-1 text-base sm:text-lg text-white/80">{record.artist}</p>
            {meta && <p className="mt-2 text-[12px] uppercase tracking-[0.15em] text-white/50">{meta}</p>}
            {/* Room for the tags is kept while they load. */}
            {isPending ? (
              <div className="mt-4 h-[22px]" aria-hidden />
            ) : tags.length > 0 && (
              <div className="mt-4 flex justify-center animate-fade-in">
                <Tags tags={tags.slice(0, 6)} dark />
              </div>
            )}
          </div>
        </div>

        {/* Beside the record where there is room. Its space is held while it loads, so the record does not move. */}
        {(isPending || tracks.length > 0) && (
          <aside
            key={`tracks-${record.id}`}
            aria-label="Tracklist"
            aria-busy={isPending}
            className="hidden lg:block w-80 max-h-[70vh] overflow-y-auto pr-2"
          >
            <h3 className="text-[10px] uppercase tracking-[0.25em] text-white/50 mb-3">Tracklist</h3>
            {isPending ? (
              <div className="space-y-2" aria-hidden>
                {[70, 55, 80, 60, 45, 75, 65, 50].map((w, i) => (
                  <span key={i} className="block h-3 bg-white/10 animate-pulse" style={{ width: `${w}%` }} />
                ))}
              </div>
            ) : (
              <div className="animate-fade-in"><Tracklist tracks={tracks} dark oneColumn /></div>
            )}
          </aside>
        )}
      </div>

      <div className="relative flex justify-center gap-6 pb-8 sm:pb-10 pt-4">
        {onShuffle && (
          <button
            onClick={onShuffle}
            className="flex items-center gap-2 px-4 py-2 border border-white/30 text-[11px] uppercase tracking-[0.15em] text-white/80 hover:text-white hover:border-white/60 transition-colors"
          >
            <Shuffle size={14} /> Play another
          </button>
        )}
        {(isPending || more) && <AppleMusicLink url={more?.appleMusicUrl} exact={more?.appleMusicExact ?? false} dark />}
      </div>
    </div>
  )
}

/** The sleeve, and the disc sliding out from behind it with the cover as its label. */
function Turntable({ cover }: { cover?: string }) {
  return (
    <div
      className="relative shrink-0"
      style={{
        // One size drives the layout: the sleeve's side.
        ['--s' as string]: 'min(56vw, 44vh, 420px)',
        width: 'calc(var(--s) * 1.55)',
        height: 'var(--s)',
      }}
    >
      {/* Disc, behind the sleeve until it slides out. */}
      <div className="absolute top-[2.5%] left-[1%] w-[calc(var(--s)*0.95)] h-[calc(var(--s)*0.95)] record-slide-out">
        <div className="relative w-full h-full rounded-full shadow-2xl shadow-black/70">
          <div className="absolute inset-0 rounded-full record-grooves record-spin">
            <div className="absolute inset-[32%] rounded-full overflow-hidden bg-[var(--accent)]">
              {cover && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cover} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              )}
            </div>
            <div className="absolute inset-[48.5%] rounded-full bg-black/90" />
          </div>
          {/* The light stays put while the grooves turn under it. */}
          <div className="absolute inset-0 rounded-full record-sheen pointer-events-none" aria-hidden />
        </div>
      </div>

      {/* Sleeve */}
      <div className="absolute inset-y-0 left-0 w-[var(--s)] shadow-2xl shadow-black/60">
        <SleeveImage cover={cover} />
      </div>
    </div>
  )
}

function SleeveImage({ cover }: { cover?: string }) {
  const [failed, setFailed] = useState(false)
  if (!cover || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-neutral-800 text-white/40">
        <Disc3 className="w-1/3 h-1/3" />
      </div>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={cover}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  )
}

/** Asks the browser to keep the screen on while mounted. Fails quietly where unsupported. */
function useWakeLock() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const request = async () => {
      try {
        const l = await navigator.wakeLock.request('screen')
        if (cancelled) void l.release()
        else lock = l
      } catch {
        // Refused (battery saver, hidden tab): the view still works.
      }
    }
    // The lock drops when the tab is hidden; take it again on return.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void request()
    }
    void request()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release()
    }
  }, [])
}
