import { describe, expect, it } from 'vitest'
import { formToEdit } from '../RecordEditForm'
import type { VinylRecord } from '@/lib/types'

const record: VinylRecord = {
  id: 'r1', artist: 'Portishead', title: 'Dummy', label: 'Go! Beat', released: 1994,
  folder: 'Trip hop', rating: 4, purchasePrice: 32.5, purchaseCurrency: 'CAD', addedAt: 0,
}

const form = {
  artist: 'Portishead', title: 'Dummy', label: 'Go! Beat', catalogNumber: '', format: '', released: '1994',
  folder: 'Trip hop', rating: '4', mediaCondition: '', sleeveCondition: '', notes: '', purchasePrice: '32.50', purchaseCurrency: 'CAD',
}

describe('formToEdit', () => {
  it('sends nothing when nothing changed', () => {
    expect(formToEdit(record, form, false)).toEqual({ edit: {} })
  })

  it('sends only the changed fields, cleared ones as null', () => {
    expect(formToEdit(record, { ...form, rating: '0', folder: '', notes: ' Signed ', purchasePrice: '30,00' }, false)).toEqual({
      edit: { rating: null, folder: null, notes: 'Signed', purchasePrice: 30 },
    })
  })

  it('leaves release details out for synced records', () => {
    expect(formToEdit(record, { ...form, title: 'Other' }, true)).toEqual({ edit: {} })
  })

  it('catches bad input before sending', () => {
    expect(formToEdit(record, { ...form, released: '94' }, false)).toEqual({ error: expect.stringMatching(/Year/) })
    expect(formToEdit(record, { ...form, purchasePrice: 'lots' }, false)).toEqual({ error: expect.stringMatching(/Price/) })
    expect(formToEdit(record, { ...form, title: ' ' }, false)).toEqual({ error: expect.stringMatching(/Title/) })
  })
})
