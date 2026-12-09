import type { CollectionChangeSet } from '../../Collection'
import type Model from '../../Model'
import type { Matcher } from '../encodeMatcher'

// Up to this many removals in one change set are applied with indexOf + splice (native, cheap for a
// handful of records); above it, one compaction pass over the list is cheaper.
const SPLICE_REMOVALS_LIMIT = 8

// WARN: Mutates arguments
//
// `mutableMatchingRecords` and `mutableMatchingRecordSet` must hold the same records; both are
// updated in place. The Set answers "is this record in the list?" in O(1), and many removals are
// applied in one compaction pass per change set, so a change set of C changes against a list of N
// records costs O(C + N) instead of O(C * N) (a large pull used to be quadratic per observer).
//
// Result order is the same as applying the changes one by one: untouched records keep their
// position, records that start matching are appended in change order, and a record that stops
// matching and then matches again within the same change set moves to the end.
//
// If the matcher throws partway through, the changes processed so far are still applied to the
// array (as the old one-by-one version did), so the array and the Set stay in step.
export default function processChangeSet<Record extends Model>(
  changeSet: CollectionChangeSet<Record>,
  matcher: Matcher<Record>,
  mutableMatchingRecords: Record[],
  mutableMatchingRecordSet: Set<Record>,
): boolean {
  let shouldEmit = false
  // Records removed from the Set during this change set (may repeat, may include records that were
  // only appended during this change set)
  const removed: Record[] = []
  // Records to append, in order. A Set keeps insertion order, and delete + add moves a record to the
  // end, which is what a push after a splice did.
  const appended: Set<Record> = new Set()

  try {
    changeSet.forEach((change) => {
      const { record, type } = change
      const currentlyMatching = mutableMatchingRecordSet.has(record)

      if (type === 'destroyed') {
        if (currentlyMatching) {
          // Remove if record was deleted
          mutableMatchingRecordSet.delete(record)
          appended.delete(record)
          removed.push(record)
          shouldEmit = true
        }
        return
      }

      const matches = matcher(record._raw)

      if (currentlyMatching && !matches) {
        // Remove if doesn't match anymore
        mutableMatchingRecordSet.delete(record)
        appended.delete(record)
        removed.push(record)
        shouldEmit = true
      } else if (matches && !currentlyMatching) {
        // Add if should be included but isn't
        mutableMatchingRecordSet.add(record)
        appended.add(record)
        shouldEmit = true
      }
    })
  } finally {
    // A record must leave the array if it no longer matches, or if it will be re-appended at the end
    if (removed.length > SPLICE_REMOVALS_LIMIT) {
      let writeIndex = 0
      for (let readIndex = 0; readIndex < mutableMatchingRecords.length; readIndex += 1) {
        const record = mutableMatchingRecords[readIndex]
        if (mutableMatchingRecordSet.has(record) && !appended.has(record)) {
          mutableMatchingRecords[writeIndex] = record
          writeIndex += 1
        }
      }
      mutableMatchingRecords.length = writeIndex
    } else {
      removed.forEach((record) => {
        // -1 if it was only appended during this change set, or already spliced out
        const index = mutableMatchingRecords.indexOf(record)
        if (index > -1) {
          mutableMatchingRecords.splice(index, 1)
        }
      })
    }

    appended.forEach((record) => {
      mutableMatchingRecords.push(record)
    })
  }

  return shouldEmit
}
