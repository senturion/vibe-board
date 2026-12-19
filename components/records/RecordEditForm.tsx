'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { useRecordEditOptions } from '@/hooks/useRecords'
import type { RecordEdit, VinylRecord } from '@/lib/types'

const inputClass =
  'w-full bg-[var(--bg-tertiary)] border border-[var(--border)] px-2 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-60'

interface FormState {
  artist: string
  title: string
  label: string
  catalogNumber: string
  format: string
  released: string
  folder: string
  rating: string
  mediaCondition: string
  sleeveCondition: string
  notes: string
  purchasePrice: string
  purchaseCurrency: string
}

function initialState(r: VinylRecord): FormState {
  return {
    artist: r.artist,
    title: r.title,
    label: r.label ?? '',
    catalogNumber: r.catalogNumber ?? '',
    format: r.format ?? '',
    released: r.released?.toString() ?? '',
    folder: r.folder ?? '',
    rating: (r.rating ?? 0).toString(),
    mediaCondition: r.mediaCondition ?? '',
    sleeveCondition: r.sleeveCondition ?? '',
    notes: r.notes ?? '',
    purchasePrice: r.purchasePrice?.toFixed(2) ?? '',
    purchaseCurrency: r.purchaseCurrency ?? '',
  }
}

/** Keeps the current value selectable even if Discogs no longer offers it. */
const withCurrent = (choices: string[], current: string) =>
  current && !choices.includes(current) ? [current, ...choices] : choices

type Parsed = { edit: RecordEdit } | { error: string }

/** The fields that differ from the record, ready to send. */
export function formToEdit(record: VinylRecord, f: FormState, synced: boolean): Parsed {
  const edit: RecordEdit = {}
  const text = (v: string) => v.trim() || null
  const same = (a: string | number | null | undefined, b: string | number | null) => (a ?? null) === b

  if (!synced) {
    if (!f.artist.trim()) return { error: 'Artist cannot be empty.' }
    if (!f.title.trim()) return { error: 'Title cannot be empty.' }
    if (f.artist.trim() !== record.artist) edit.artist = f.artist.trim()
    if (f.title.trim() !== record.title) edit.title = f.title.trim()
    if (!same(record.label, text(f.label))) edit.label = text(f.label)
    if (!same(record.catalogNumber, text(f.catalogNumber))) edit.catalogNumber = text(f.catalogNumber)
    if (!same(record.format, text(f.format))) edit.format = text(f.format)
    let released: number | null = null
    if (f.released.trim()) {
      released = Number(f.released)
      if (!Number.isInteger(released) || released < 1877 || released > 2100) return { error: 'Year must be between 1877 and 2100.' }
    }
    if (!same(record.released, released)) edit.released = released
  }

  if (!same(record.folder, text(f.folder))) edit.folder = text(f.folder)
  const rating = Number(f.rating) || null
  if (!same(record.rating, rating)) edit.rating = rating
  if (!same(record.mediaCondition, text(f.mediaCondition))) edit.mediaCondition = text(f.mediaCondition)
  if (!same(record.sleeveCondition, text(f.sleeveCondition))) edit.sleeveCondition = text(f.sleeveCondition)
  if (!same(record.notes, text(f.notes))) edit.notes = text(f.notes)

  let price: number | null = null
  if (f.purchasePrice.trim()) {
    price = Number(f.purchasePrice.replace(',', '.'))
    if (!Number.isFinite(price) || price < 0) return { error: 'Price must be a positive number.' }
    price = Math.round(price * 100) / 100
  }
  if (!same(record.purchasePrice, price)) edit.purchasePrice = price
  const currency = text(f.purchaseCurrency)?.toUpperCase() ?? null
  if (!same(record.purchaseCurrency, currency)) edit.purchaseCurrency = currency

  return { edit }
}

export function RecordEditForm({ record, knownFolders, onSave, onCancel }: {
  record: VinylRecord
  /** Folders already used in the collection, suggested for unsynced records. */
  knownFolders: string[]
  onSave: (edit: RecordEdit) => Promise<void>
  onCancel: () => void
}) {
  const synced = record.discogsInstanceId !== undefined
  const options = useRecordEditOptions(synced)
  const [form, setForm] = useState(() => initialState(record))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = (key: keyof FormState) => (e: { target: { value: string } }) =>
    setForm(prev => ({ ...prev, [key]: e.target.value }))

  const folderChoices = useMemo(
    () => (options.data ? withCurrent(options.data.folders, record.folder ?? '') : null),
    [options.data, record.folder],
  )

  const waitingForOptions = synced && options.isPending

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = formToEdit(record, form, synced)
    if ('error' in parsed) {
      setError(parsed.error)
      return
    }
    if (Object.keys(parsed.edit).length === 0) {
      onCancel()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSave(parsed.edit)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  const conditionInput = (key: 'mediaCondition' | 'sleeveCondition', label: string, choices: string[] | null | undefined) => (
    <Field label={label}>
      {choices ? (
        <select value={form[key]} onChange={set(key)} disabled={saving} className={inputClass}>
          <option value="">Not set</option>
          {withCurrent(choices, record[key] ?? '').map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      ) : (
        <input value={form[key]} onChange={set(key)} disabled={saving || waitingForOptions} maxLength={100} className={inputClass} />
      )}
    </Field>
  )

  return (
    <form onSubmit={submit} className="space-y-3" aria-label={`Edit ${record.title}`}>
      {synced ? (
        <p className="text-[12px] text-[var(--text-tertiary)]">
          Changes to rating, folder, conditions and notes are saved to Discogs too. Price stays here.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Field label="Artist"><input value={form.artist} onChange={set('artist')} disabled={saving} maxLength={500} required className={inputClass} /></Field>
          <Field label="Title"><input value={form.title} onChange={set('title')} disabled={saving} maxLength={500} required className={inputClass} /></Field>
          <Field label="Label"><input value={form.label} onChange={set('label')} disabled={saving} maxLength={500} className={inputClass} /></Field>
          <Field label="Catalogue #"><input value={form.catalogNumber} onChange={set('catalogNumber')} disabled={saving} maxLength={200} className={inputClass} /></Field>
          <Field label="Format"><input value={form.format} onChange={set('format')} disabled={saving} maxLength={200} placeholder="LP, Album" className={inputClass} /></Field>
          <Field label="Year"><input value={form.released} onChange={set('released')} disabled={saving} inputMode="numeric" maxLength={4} className={inputClass} /></Field>
        </div>
      )}

      {synced && options.isError && (
        <p className="text-[12px] text-red-400">Could not load your Discogs choices: {options.error.message}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Field label="Folder">
          {folderChoices ? (
            <select value={form.folder} onChange={set('folder')} disabled={saving} className={inputClass}>
              <option value="">Uncategorized</option>
              {folderChoices.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          ) : (
            <>
              <input value={form.folder} onChange={set('folder')} disabled={saving || waitingForOptions} maxLength={200} list={`folders-${record.id}`} placeholder="Uncategorized" className={inputClass} />
              <datalist id={`folders-${record.id}`}>
                {knownFolders.map(f => <option key={f} value={f} />)}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Rating">
          <select value={form.rating} onChange={set('rating')} disabled={saving} className={inputClass}>
            <option value="0">No rating</option>
            {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{'★'.repeat(n)} ({n}/5)</option>)}
          </select>
        </Field>
        {conditionInput('mediaCondition', 'Media condition', options.data?.mediaConditions)}
        {conditionInput('sleeveCondition', 'Sleeve condition', options.data?.sleeveConditions)}
        <Field label="Price paid">
          <div className="flex gap-2">
            <input value={form.purchasePrice} onChange={set('purchasePrice')} disabled={saving} inputMode="decimal" placeholder="0.00" className={inputClass} />
            <input value={form.purchaseCurrency} onChange={set('purchaseCurrency')} disabled={saving} maxLength={10} placeholder="CAD" aria-label="Currency" className={`${inputClass} w-20`} />
          </div>
        </Field>
      </div>
      <Field label="Notes">
        <textarea value={form.notes} onChange={set('notes')} disabled={saving} rows={3} maxLength={5000} className={inputClass} />
      </Field>

      {error && <p role="alert" className="text-[12px] text-red-400">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving || waitingForOptions}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--accent)] text-[var(--bg-primary)] text-[11px] uppercase tracking-[0.1em] font-medium hover:bg-[var(--accent-muted)] transition-colors disabled:opacity-60"
        >
          {saving && <Loader2 size={12} className="animate-spin" />}
          {saving ? (synced ? 'Saving to Discogs…' : 'Saving…') : 'Save'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">
          Cancel
        </button>
        {waitingForOptions && <span className="text-[12px] text-[var(--text-tertiary)]">Loading choices from Discogs…</span>}
      </div>
    </form>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[11px] text-[var(--text-tertiary)]">{label}</span>
      {children}
    </label>
  )
}
