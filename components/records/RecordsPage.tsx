'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Disc3, Search, Upload, X, ExternalLink, Trash2, Loader2 } from 'lucide-react'
import { needsCover, useRecords, type CoverStatus } from '@/hooks/useRecords'
import { parseCollectionCsv, RecordImportError, searchRecords, sortRecords } from '@/lib/records'
import type { RecordSortBy, VinylRecord } from '@/lib/types'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/EmptyState'

const NO_FOLDER = '__none__'

const SORT_OPTIONS: { id: RecordSortBy; label: string }[] = [
  { id: 'artist', label: 'Artist' },
  { id: 'title', label: 'Title' },
  { id: 'released', label: 'Year' },
  { id: 'added', label: 'Recently added' },
]

export function RecordsPage() {
  const { records, loading, error, importRecords, deleteRecord, coverStatus, fetchCovers } = useRecords()
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<RecordSortBy>('artist')
  const [openId, setOpenId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState<{ text: string; isError: boolean } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Look up cover art for any record that has not been tried yet.
  const anyNeedCover = useMemo(() => records.some(needsCover), [records])
  useEffect(() => {
    if (anyNeedCover) fetchCovers()
  }, [anyNeedCover, fetchCovers])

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

  const visible = useMemo(() => {
    const inFolder = folder === null
      ? records
      : records.filter(r => (r.folder ?? NO_FOLDER) === folder)
    return sortRecords(searchRecords(inFolder, query), sortBy)
  }, [records, folder, query, sortBy])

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
    if (!window.confirm(`Remove ${record.artist} – ${record.title} from your collection?`)) return
    setOpenId(null)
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
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          className="flex items-center gap-2 px-3 py-1.5 border border-[var(--border)] text-[11px] uppercase tracking-[0.1em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--text-tertiary)] transition-colors disabled:opacity-60"
        >
          {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          Import CSV
        </button>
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

      <CoverStatusLine status={coverStatus} onRetry={fetchCovers} />

      {/* Search, folders and sort */}
      {records.length > 0 && (
        <div className="px-4 sm:px-6 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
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
              className="bg-[var(--bg-tertiary)] border border-[var(--border)] px-2 py-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            >
              {SORT_OPTIONS.map(o => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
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
              Import a collection CSV exported from Discogs or Plastic.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-[var(--text-tertiary)]">No records match.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {visible.map(record => (
              <RecordRow
                key={record.id}
                record={record}
                open={openId === record.id}
                onToggle={() => setOpenId(openId === record.id ? null : record.id)}
                onDelete={() => handleDelete(record)}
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

function Cover({ src, size, className }: { src?: string; size: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div
        className={cn('flex items-center justify-center bg-[var(--bg-tertiary)] text-[var(--text-tertiary)] shrink-0', className)}
        style={{ width: size, height: size }}
        aria-hidden
      >
        <Disc3 size={Math.round(size * 0.45)} />
      </div>
    )
  }
  return (
    // Discogs images come straight from its CDN; Next's image optimiser would
    // only add a server round trip for a thumbnail this small.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn('object-cover bg-[var(--bg-tertiary)] shrink-0', className)}
      style={{ width: size, height: size }}
    />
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

function RecordRow({ record, open, onToggle, onDelete }: {
  record: VinylRecord
  open: boolean
  onToggle: () => void
  onDelete: () => void
}) {
  const details: [string, string | undefined][] = [
    ['Label', record.label],
    ['Catalogue #', record.catalogNumber],
    ['Format', record.format],
    ['Folder', record.folder],
    ['Media', record.mediaCondition],
    ['Sleeve', record.sleeveCondition],
    ['Rating', record.rating ? `${record.rating}/5` : undefined],
    ['Paid', record.purchasePrice !== undefined
      ? `${record.purchasePrice.toFixed(2)}${record.purchaseCurrency ? ` ${record.purchaseCurrency}` : ''}`
      : undefined],
    ['Added', new Date(record.addedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
    ['Notes', record.notes],
  ]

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
        <div className="px-4 sm:px-6 pb-4 flex flex-col sm:flex-row gap-4">
          {record.coverUrl && <Cover src={record.coverUrl} size={200} />}
          <div className="min-w-0 flex-1">
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[12px]">
              {details.filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-[var(--text-tertiary)]">{k}</dt>
                  <dd className="text-[var(--text-secondary)] break-words">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="flex items-center gap-4 mt-3">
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
              <button
                onClick={onDelete}
                className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)] hover:text-red-400 transition-colors"
              >
                <Trash2 size={12} /> Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </li>
  )
}
