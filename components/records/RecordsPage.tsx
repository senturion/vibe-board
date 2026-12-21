'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Disc3, Search, Upload, X, ExternalLink, Trash2, Loader2, RefreshCw, Pencil, Shuffle, LayoutGrid, List, Play } from 'lucide-react'
import { needsCover, useRecordExtraDetails, useRecords, type CoverStatus, type SyncStatus } from '@/hooks/useRecords'
import { parseCollectionCsv, RecordImportError, searchRecords, sortRecords } from '@/lib/records'
import type { RecordEdit, RecordSortBy, VinylRecord } from '@/lib/types'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/EmptyState'
import { Modal } from '@/components/ui/Modal'
import { useLocalStorage } from '@/hooks/useLocalStorage'
import { RecordEditForm } from './RecordEditForm'
import { NowPlaying } from './NowPlaying'
import { AppleMusicLink, Tags, Tracklist } from './RecordExtras'

const NO_FOLDER = '__none__'

const SORT_OPTIONS: { id: RecordSortBy; label: string }[] = [
  { id: 'artist', label: 'Artist' },
  { id: 'title', label: 'Title' },
  { id: 'released', label: 'Year' },
  { id: 'added', label: 'Recently added' },
]

export function RecordsPage() {
  const {
    records, loading, error, importRecords, deleteRecord, updateRecord,
    coverStatus, fetchCovers, syncStatus, syncFromDiscogs, autoSync,
  } = useRecords()
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<RecordSortBy>('artist')
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useLocalStorage<'wall' | 'list'>('records-view', 'wall')
  // The record shown in the modal: opened from the wall, or picked by shuffle.
  const [shownId, setShownId] = useState<string | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState<{ text: string; isError: boolean } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Bring the list in line with Discogs once per session.
  useEffect(() => {
    if (!loading && !error) autoSync()
  }, [loading, error, autoSync])

  // Look up cover art for any record that has not been tried yet. Not while
  // syncing: a sync brings covers for everything on Discogs.

  const anyNeedCover = useMemo(() => records.some(needsCover), [records])
  useEffect(() => {
    if (anyNeedCover && syncStatus.state !== 'running') fetchCovers()
  }, [anyNeedCover, fetchCovers, syncStatus.state])

  const folders = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of records) {
      const key = r.folder ?? NO_FOLDER
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()].sort(([a], [b]) => {
      if (a === NO_FOLDER) return 1
      if (b === NO_FOLDER) return -1
      return a.localeCompare(b)
    })
  }, [records])

  const knownFolders = useMemo(() => folders.map(([key]) => key).filter(k => k !== NO_FOLDER), [folders])

  const visible = useMemo(() => {
    const inFolder = folder === null
      ? records
      : records.filter(r => (r.folder ?? NO_FOLDER) === folder)
    return sortRecords(searchRecords(inFolder, query), sortBy)
  }, [records, folder, query, sortBy])

  const shown = shownId ? records.find(r => r.id === shownId) : undefined

  const playing = playingId ? records.find(r => r.id === playingId) : undefined

  /** A random record from those showing, other than the given one. */
  const pickRandom = (exceptId: string | null) => {
    const pool = visible.length > 1 ? visible.filter(r => r.id !== exceptId) : visible
    return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)].id : null
  }
  const shuffle = () => setShownId(pickRandom(shownId))

  const play = (id: string) => {
    setShownId(null)
    setOpenId(null)
    setPlayingId(id)
  }
  const closePlaying = useCallback(() => setPlayingId(null), [])

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    setImportMessage(null)
    try {
      const parsed = parseCollectionCsv(await file.text())
      const { added, skipped } = await importRecords(parsed)
      const parts = [`Added ${added} record${added === 1 ? '' : 's'}.`]
      if (skipped > 0) parts.push(`${skipped} already in your collection.`)
      setImportMessage({ text: parts.join(' '), isError: false })
    } catch (err) {
      const message = err instanceof RecordImportError || err instanceof Error ? err.message : String(err)
      setImportMessage({ text: `Import failed: ${message}`, isError: true })
    } finally {
      setImporting(false)
    }
  }

  const handleDelete = async (record: VinylRecord) => {
    const fromDiscogs = record.discogsInstanceId !== undefined
    const question = fromDiscogs
      ? `Remove ${record.artist} – ${record.title} from this list? It is still in your Discogs collection, so the next sync will add it back. To remove it for good, remove it on Discogs.`
      : `Remove ${record.artist} – ${record.title} from your collection?`
    if (!window.confirm(question)) return
    setOpenId(null)
    setShownId(null)
    await deleteRecord(record.id)
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          <Disc3 size={20} className="text-[var(--accent)] shrink-0" />
          <h1 className="text-lg font-medium text-[var(--text-primary)]">Records</h1>
          {records.length > 0 && (
            <span className="text-[12px] text-[var(--text-tertiary)] tabular-nums">{records.length}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => syncFromDiscogs()}
            disabled={syncStatus.state === 'running'}
            title="Copy your Discogs collection into this list"
            className="flex items-center gap-2 px-3 py-1.5 border border-[var(--border)] text-[11px] uppercase tracking-[0.1em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--text-tertiary)] transition-colors disabled:opacity-60"
          >
            <RefreshCw size={14} className={cn(syncStatus.state === 'running' && 'animate-spin')} />
            Sync
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="flex items-center gap-2 px-3 py-1.5 border border-[var(--border)] text-[11px] uppercase tracking-[0.1em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--text-tertiary)] transition-colors disabled:opacity-60"
          >
            {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            <span className="hidden sm:inline">Import CSV</span>
            <span className="sm:hidden">CSV</span>
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          onChange={handleFile}
          className="hidden"
          aria-label="Choose a Discogs collection CSV"
        />
      </div>

      {importMessage && (
        <div
          role="status"
          className={cn(
            'flex items-start justify-between gap-3 px-4 sm:px-6 py-2 text-[12px] border-b border-[var(--border-subtle)]',
            importMessage.isError ? 'text-red-400' : 'text-[var(--text-secondary)]',
          )}
        >
          <span>{importMessage.text}</span>
          <button onClick={() => setImportMessage(null)} aria-label="Dismiss" className="text-[var(--text-tertiary)]">
            <X size={14} />
          </button>
        </div>
      )}

      <SyncStatusLine status={syncStatus} onConfirmRemovals={() => syncFromDiscogs({ confirmRemovals: true })} onRetry={() => syncFromDiscogs()} />
      {/* The sync line already says a token is missing. */}
      {!(coverStatus.state === 'no-token' && syncStatus.state === 'no-token') && (
        <CoverStatusLine status={coverStatus} onRetry={fetchCovers} />
      )}

      {/* Search, folders and sort */}
      {records.length > 0 && (
        <div className="px-4 sm:px-6 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] space-y-3">
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <div className="relative basis-full sm:basis-0 sm:flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search artist, title, label, catalogue number…"
                aria-label="Search records"
                className="w-full bg-[var(--bg-tertiary)] border border-[var(--border)] pl-9 pr-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value as RecordSortBy)}
              aria-label="Sort by"
              className="flex-1 sm:flex-none bg-[var(--bg-tertiary)] border border-[var(--border)] px-2 py-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {SORT_OPTIONS.map(o => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
            <div className="flex border border-[var(--border)]" role="group" aria-label="View">
              <ViewButton label="Cover wall" active={view === 'wall'} onClick={() => setView('wall')}><LayoutGrid size={14} /></ViewButton>
              <ViewButton label="List" active={view === 'list'} onClick={() => setView('list')}><List size={14} /></ViewButton>
            </div>
            <button
              onClick={shuffle}
              disabled={visible.length === 0}
              title="Pick a record at random"
              aria-label="Shuffle"
              className="flex items-center gap-2 px-3 py-2 bg-[var(--accent)] text-[var(--bg-primary)] text-[11px] uppercase tracking-[0.1em] font-medium hover:bg-[var(--accent-muted)] transition-colors disabled:opacity-60"
            >
              <Shuffle size={14} />
              Shuffle
            </button>
          </div>
          {folders.length > 1 && (
            <div className="flex gap-1 flex-wrap">
              <FolderChip label="All" count={records.length} active={folder === null} onClick={() => setFolder(null)} />
              {folders.map(([key, count]) => (
                <FolderChip
                  key={key}
                  label={key === NO_FOLDER ? 'Uncategorized' : key}
                  count={count}
                  active={folder === key}
                  onClick={() => setFolder(folder === key ? null : key)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <LoadingState message="Loading records..." />
        ) : error ? (
          <div className="p-6 text-[13px] text-red-400">
            Could not load your records: {error}
            {/relation .*records|records.*does not exist|schema cache/i.test(error) && (
              <p className="mt-2 text-[var(--text-secondary)]">
                The records table may not exist yet. Run <code>supabase/migrations/2026-12-19-records.sql</code> in the Supabase SQL Editor.
              </p>
            )}
          </div>
        ) : records.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12">
            <Disc3 size={48} className="text-[var(--text-tertiary)] mb-4" />
            <p className="text-[var(--text-secondary)] mb-2">No records yet</p>
            <p className="text-[12px] text-[var(--text-tertiary)] max-w-sm">
              Press Sync to copy your Discogs collection, or import a collection CSV exported from Discogs or Plastic.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-[var(--text-tertiary)]">No records match.</p>
        ) : view === 'wall' ? (
          <RecordWall records={visible} onOpen={setShownId} />
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {visible.map(record => (
              <RecordRow
                key={record.id}
                record={record}
                open={openId === record.id}
                onToggle={() => setOpenId(openId === record.id ? null : record.id)}
                onDelete={() => handleDelete(record)}
                onSave={async edit => { await updateRecord(record.id, edit) }}
                onPlay={() => play(record.id)}
                knownFolders={knownFolders}
              />
            ))}
          </ul>
        )}
        {!loading && records.length > 0 && visible.length > 0 && visible.length < records.length && (
          <p className="px-6 py-3 text-[11px] text-[var(--text-tertiary)]">
            Showing {visible.length} of {records.length}
          </p>
        )}
      </div>

      <Modal
        isOpen={!!shown}
        onClose={() => setShownId(null)}
        title={shown?.title}
        description={shown?.artist}
        size="3xl"
        className="max-h-[92vh] overflow-y-auto mx-3"
      >
        {shown && (
          <>
            <RecordDetails
              key={shown.id}
              record={shown}
              large
              knownFolders={knownFolders}
              onDelete={() => handleDelete(shown)}
              onSave={async edit => { await updateRecord(shown.id, edit) }}
              onPlay={() => play(shown.id)}
            />
            {visible.length > 1 && (
              <div className="flex justify-end mt-4 pt-3 border-t border-[var(--border-subtle)]">
                <button
                  onClick={shuffle}
                  className="flex items-center gap-2 text-[12px] text-[var(--accent)] hover:underline"
                >
                  <Shuffle size={13} /> Shuffle again
                </button>
              </div>
            )}
          </>
        )}
      </Modal>

      {playing && (
        <NowPlaying
          record={playing}
          onClose={closePlaying}
          onShuffle={visible.length > 1 ? () => setPlayingId(pickRandom(playing.id)) : undefined}
        />
      )}
    </div>
  )
}

function SyncStatusLine({ status, onConfirmRemovals, onRetry }: {
  status: SyncStatus
  onConfirmRemovals: () => void
  onRetry: () => void
}) {
  if (status.state === 'idle') return null
  let text: string
  let action: { label: string; onClick: () => void } | null = null
  let isError = false
  switch (status.state) {
    case 'running':
      text = 'Syncing with Discogs…'
      break
    case 'no-token':
      text = 'Syncing and cover art need a Discogs token: set DISCOGS_TOKEN in Vercel and redeploy.'
      break
    case 'error':
      text = `Sync failed: ${status.message}`
      action = { label: 'Try again', onClick: onRetry }
      isError = true
      break
    case 'done': {
      const r = status.result
      const changes = [
        r.added && `${r.added} added`,
        r.linked && `${r.linked} matched to your imports`,
        r.removed && `${r.removed} removed`,
      ].filter(Boolean)
      text = `Synced with Discogs (${r.username}): ${r.total} record${r.total === 1 ? '' : 's'}${changes.length ? `, ${changes.join(', ')}` : ', no changes'}.`
      if (r.removalHeld) {
        text += ` ${r.removalHeld} records are no longer on Discogs and were kept, as that is more than half your list.`
        action = { label: `Remove ${r.removalHeld}`, onClick: onConfirmRemovals }
      }
      break
    }
  }
  return (
    <div className="flex items-center gap-3 px-4 sm:px-6 py-2 text-[12px] text-[var(--text-tertiary)] border-b border-[var(--border-subtle)]">
      {status.state === 'running' && <Loader2 size={12} className="animate-spin shrink-0" />}
      <span className={cn(isError && 'text-red-400')}>{text}</span>
      {action && (
        <button onClick={action.onClick} className="text-[var(--accent)] hover:underline shrink-0">{action.label}</button>
      )}
    </div>
  )
}

function CoverStatusLine({ status, onRetry }: { status: CoverStatus; onRetry: () => void }) {
  if (status.state === 'idle') return null
  let text: string
  switch (status.state) {
    case 'running':
      text = status.pending ? `Fetching cover art from Discogs… ${status.pending} to go` : 'Fetching cover art from Discogs…'
      break
    case 'waiting':
      text = `Discogs limits requests to 60 a minute. ${status.pending} covers to go; carrying on in ${status.seconds} s.`
      break
    case 'no-token':
      text = 'Cover art needs a Discogs token: set DISCOGS_TOKEN in Vercel and redeploy.'
      break
    case 'error':
      text = `Cover art lookup stopped: ${status.message}`
      break
  }
  return (
    <div className="flex items-center gap-3 px-4 sm:px-6 py-2 text-[12px] text-[var(--text-tertiary)] border-b border-[var(--border-subtle)]">
      {(status.state === 'running' || status.state === 'waiting') && <Loader2 size={12} className="animate-spin shrink-0" />}
      <span className={cn(status.state === 'error' && 'text-red-400')}>{text}</span>
      {status.state === 'error' && (
        <button onClick={onRetry} className="text-[var(--accent)] hover:underline shrink-0">Try again</button>
      )}
    </div>
  )
}

function ViewButton({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={cn(
        'px-2.5 transition-colors',
        active ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]' : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]',
      )}
    >
      {children}
    </button>
  )
}

function FolderChip({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'px-2 py-1 text-[11px] rounded transition-colors',
        active
          ? 'bg-[var(--accent)] text-[var(--bg-primary)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]',
      )}
    >
      {label} <span className="opacity-70 tabular-nums">{count}</span>
    </button>
  )
}

function RecordRow({ record, open, onToggle, onDelete, onSave, onPlay, knownFolders }: {
  record: VinylRecord
  open: boolean
  onToggle: () => void
  onDelete: () => void
  onPlay: () => void
  onSave: (edit: RecordEdit) => Promise<void>
  knownFolders: string[]
}) {
  return (
    <li>
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 sm:px-6 py-3 text-left hover:bg-[var(--bg-secondary)] transition-colors"
      >
        <Cover src={record.coverThumbUrl} size={44} />
        <div className="flex-1 min-w-0">
          <p className="text-[14px] text-[var(--text-primary)] truncate">{record.title}</p>
          <p className="text-[12px] text-[var(--text-secondary)] truncate">
            {record.artist}
            {record.label && <span className="text-[var(--text-tertiary)]"> · {record.label}</span>}
          </p>
        </div>
        {record.released && (
          <span className="text-[12px] text-[var(--text-tertiary)] tabular-nums shrink-0" title="Year of this pressing">
            {record.released}
          </span>
        )}
      </button>
      {open && (
        <div className="px-4 sm:px-6 pb-4">
          <RecordDetails record={record} onDelete={onDelete} onSave={onSave} onPlay={onPlay} knownFolders={knownFolders} />
        </div>
      )}
    </li>
  )
}

/** Cover, details and actions of one record, with its edit form. */
function RecordDetails({ record, onDelete, onSave, onPlay, knownFolders, large }: {
  record: VinylRecord
  onDelete: () => void
  onPlay: () => void
  onSave: (edit: RecordEdit) => Promise<void>
  knownFolders: string[]
  /** The dialog's layout: a bigger cover. */
  large?: boolean
}) {
  // The modal keys this by record, so a shuffle starts out of edit mode.
  const [editing, setEditing] = useState(false)
  const extra = useRecordExtraDetails(record.id)
  const more = extra.data

  const year = record.released && more?.originalYear && more.originalYear < record.released
    ? `${record.released} (first released ${more.originalYear})`
    : record.released?.toString()
  const community = more?.community
  const onDiscogs = community && (community.have > 0 || community.rating)
    ? [
        `${community.have.toLocaleString()} have`,
        `${community.want.toLocaleString()} want`,
        community.rating ? `★ ${community.rating.average.toFixed(2)} (${community.rating.count.toLocaleString()})` : '',
      ].filter(Boolean).join(' · ')
    : undefined

  const details: [string, string | undefined][] = [
    ['Year', year],
    ['Label', record.label],
    ['Catalogue #', record.catalogNumber],
    ['Format', record.format],
    ['Country', more?.country],
    ['Folder', record.folder],
    ['Media', record.mediaCondition],
    ['Sleeve', record.sleeveCondition],
    ['Rating', record.rating ? `${'★'.repeat(record.rating)}${'☆'.repeat(5 - record.rating)}` : undefined],
    ['Paid', record.purchasePrice !== undefined
      ? `${record.purchasePrice.toFixed(2)}${record.purchaseCurrency ? ` ${record.purchaseCurrency}` : ''}`
      : undefined],
    ['Added', new Date(record.addedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
    ['On Discogs', onDiscogs],
    ['Notes', record.notes],
  ]
  const tags = [...(more?.genres ?? []), ...(more?.styles ?? [])].filter((t, i, all) => all.indexOf(t) === i)

  return (
    <div>
      <div className={cn('flex flex-col sm:flex-row', large ? 'gap-6' : 'gap-4')}>
        {record.coverUrl && (
          large
            ? <div className="w-full sm:w-[340px] shrink-0"><Cover src={record.coverUrl} fill className="shadow-lg shadow-black/20" /></div>
            : <Cover src={record.coverUrl} size={200} className="self-center sm:self-start" />
        )}
        <div className="min-w-0 flex-1">
          {editing ? (
            <RecordEditForm
              record={record}
              knownFolders={knownFolders}
              onSave={async edit => {
                await onSave(edit)
                setEditing(false)
              }}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <>
              {tags.length > 0 && <div className="mb-3"><Tags tags={tags} /></div>}
              <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[12px]">
                {details.filter(([, v]) => v).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-[var(--text-tertiary)]">{k}</dt>
                    <dd className="text-[var(--text-secondary)] break-words">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap items-center gap-4 mt-3">
                <button
                  onClick={onPlay}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--accent)] text-[var(--bg-primary)] text-[11px] uppercase tracking-[0.1em] font-medium hover:bg-[var(--accent-muted)] transition-colors"
                >
                  <Play size={12} /> Play
                </button>
                {more && <AppleMusicLink url={more.appleMusicUrl} exact={more.appleMusicExact} />}
                {record.discogsReleaseId !== undefined && (
                  <a
                    href={`https://www.discogs.com/release/${record.discogsReleaseId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-[12px] text-[var(--accent)] hover:underline"
                  >
                    <ExternalLink size={12} /> View on Discogs
                  </a>
                )}
              </div>
              <div className="flex items-center gap-4 mt-3">
                <button
                  onClick={() => setEditing(true)}
                  className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <Pencil size={12} /> Edit
                </button>
                <button
                  onClick={onDelete}
                  className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)] hover:text-red-400 transition-colors"
                >
                  <Trash2 size={12} /> Remove
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {!editing && (
        extra.isPending ? (
          <p className="mt-5 text-[12px] text-[var(--text-tertiary)] flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" /> Loading tracklist…
          </p>
        ) : more?.tracklist?.length ? (
          <div className="mt-5 pt-4 border-t border-[var(--border-subtle)]">
            <h3 className="text-[10px] uppercase tracking-[0.2em] text-[var(--text-tertiary)] mb-3">Tracklist</h3>
            <Tracklist tracks={more.tracklist} />
          </div>
        ) : null
      )}
    </div>
  )
}

/** Covers in a grid; choosing one opens it. */
function RecordWall({ records, onOpen }: { records: VinylRecord[]; onOpen: (id: string) => void }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-4 gap-y-5 p-4 sm:p-6">
      {records.map(record => (
        <li key={record.id}>
          <button
            onClick={() => onOpen(record.id)}
            className="group block w-full text-left"
            title={`${record.artist} – ${record.title}${record.released ? ` (${record.released})` : ''}`}
          >
            <Cover
              src={record.coverUrl ?? record.coverThumbUrl}
              fill
              className="shadow-md shadow-black/20 transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)]"
            />
            <p className="mt-2 text-[13px] leading-tight text-[var(--text-primary)] truncate">{record.title}</p>
            <p className="text-[12px] leading-tight text-[var(--text-secondary)] truncate">{record.artist}</p>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Cover({ src, size, fill, className }: { src?: string; size?: number; fill?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false)
  const style = fill ? undefined : { width: size, height: size }
  const box = fill ? 'w-full aspect-square' : ''
  if (!src || failed) {
    return (
      <div
        className={cn('flex items-center justify-center bg-[var(--bg-tertiary)] text-[var(--text-tertiary)] shrink-0', box, className)}
        style={style}
        aria-hidden
      >
        <Disc3 size={fill ? 40 : Math.round((size ?? 44) * 0.45)} />
      </div>
    )
  }
  return (
    // Discogs images come straight from its CDN; Next's image optimiser would
    // only add a server round trip.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={fill ? undefined : size}
      height={fill ? undefined : size}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn('object-cover bg-[var(--bg-tertiary)] shrink-0', box, className)}
      style={style}
    />
  )
}
