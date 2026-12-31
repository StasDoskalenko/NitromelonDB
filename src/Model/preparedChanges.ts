import type Model from './index'
import type { RawRecord } from '../RawRecord'

// What's needed to undo one `prepareUpdate()` / `prepareMarkAsDeleted()` /
// `prepareDestroyPermanently()` if `database.batch()` rejects before it's saved.
//
// `record._preparedChanges` lists them, oldest first. There's more than one only if the record is
// prepared again while an earlier batch is still running. Only the last one can be not sent yet.
export type PreparedChange = {
  record: Model
  // The record's `_raw` object before the change (sync's updaters replace it), and a copy of its
  // values. `before` is null if they aren't known, and then undoing leaves the values as they are
  raw: RawRecord
  before: RawRecord | null
  // Was it passed to `database.batch()`?
  isSent: boolean
}

export const pendingChangesHelp =
  'This usually means that it was prepared (e.g. with prepareUpdate()) but not passed to database.batch(), or that it was prepared twice. See https://stasdoskalenko.github.io/NitromelonDB/docs/CommonErrors#pending-changes'

// Restores the original object in place, since other code may hold a reference to it
export function restoreRaw(record: Model, raw: RawRecord, before: RawRecord): void {
  Object.keys(raw).forEach((key) => {
    if (!(key in before)) {
      delete raw[key]
    }
  })
  Object.assign(raw, before)
  record._raw = raw
}

const lastUnsentChange = ({ _preparedChanges: changes }: Model): PreparedChange | null => {
  const last = changes ? changes[changes.length - 1] : null
  return last && !last.isSent ? last : null
}

export function addPreparedChange(record: Model, raw: RawRecord, before: RawRecord | null): void {
  const change = { record, raw, before, isSent: false }
  if (!record._preparedChanges) {
    record._preparedChanges = [change]
    return
  }
  // A change that wasn't sent was abandoned (`_preparedState` was cleared by hand)
  if (lastUnsentChange(record)) {
    record._preparedChanges.pop()
  }
  record._preparedChanges.push(change)
}

// Returns null if there's nothing to undo it with (`_preparedState` was set by hand)
export function sendPreparedChange(record: Model): PreparedChange | null {
  const change = lastUnsentChange(record)
  if (change) {
    change.isSent = true
  }
  return change
}

function removeChanges(record: Model, start: number, count: number): void {
  const changes = record._preparedChanges as PreparedChange[]
  if (count === changes.length) {
    record._preparedChanges = null
  } else {
    changes.splice(start, count)
  }
}

// Call when the change is saved. Earlier changes are dropped too: they can't be undone anymore
export function forgetPreparedChange(change: PreparedChange): void {
  const { record } = change
  const index = record._preparedChanges ? record._preparedChanges.indexOf(change) : -1
  if (index !== -1) {
    removeChanges(record, 0, index + 1)
  }
}

// Call when the change failed to save
export function undoPreparedChange(change: PreparedChange): void {
  const { record, raw, before } = change
  const index = record._preparedChanges ? record._preparedChanges.indexOf(change) : -1
  if (!record._preparedChanges || index === -1) {
    return
  }

  if (before) {
    const next = record._preparedChanges[index + 1]
    const isNextAbandoned = next && !next.isSent && !record._preparedState
    if (next && !isNextAbandoned) {
      // The record has newer values now, so leave them. But if they fail to save too, the record
      // must go back to the last saved values, and not to the ones that just failed
      next.raw = raw
      next.before = before
    } else {
      restoreRaw(record, raw, before)
    }
  }
  removeChanges(record, index, 1)
}

// Undoes a prepared update or delete that didn't get as far as being sent. Prepared creates are left
// as they are, so that they can be batched again
export function undoUnsentChange(record: Model | null | undefined | false): void {
  if (!record || !record._preparedState || record._preparedState === 'create') {
    return
  }
  record._preparedState = null
  const change = lastUnsentChange(record)
  change && undoPreparedChange(change)
}

// Prepares all records, or (if one of them throws) none
export function prepareAll<T extends Model>(records: T[], prepare: (record: T) => unknown): T[] {
  let preparedCount = 0
  try {
    records.forEach((record) => {
      prepare(record)
      preparedCount += 1
    })
  } catch (error) {
    records.slice(0, preparedCount).forEach(undoUnsentChange)
    throw error
  }
  return records
}
