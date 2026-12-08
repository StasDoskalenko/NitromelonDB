import type { CollectionChangeSet } from '../../Collection'
import type Model from '../../Model'
import type { Matcher } from '../encodeMatcher'

// WARN: Mutates arguments
//
// `mutableMatchingRecords` and `mutableMatchingRecordSet` must hold the same records; both are
// updated in place. The Set answers "is this record in the list?" in O(1), and removals are applied
// in one compaction pass per change set, so a change set of C changes against a list of N records
// costs O(C + N) instead of O(C * N) (a large pull used to be quadratic per observer).
//
// Result order is the same as applying the changes one by one: untouched records keep their
// position, records that start matching are appended in change order, and a record that stops
// matching and then matches again within the same change set moves to the end.
export default function processChangeSet<Record extends Model>(
  changeSet: CollectionChangeSet<Record>,
  matcher: Matcher<Record>,
  mutableMatchingRecords: Record[],
  mutableMatchingRecordSet: Set<Record>,
): boolean {
  let shouldEmit = false
  let hasRemovals = false
  // Records to append, in order. A Map keeps insertion order, and delete + set moves a key to the
  // end, which is what a push after a splice did.
  const appended: Map<Record, true> = new Map()

  changeSet.forEach((change) => {
    const { record, type } = change
    const currentlyMatching = mutableMatchingRecordSet.has(record)

    if (type === 'destroyed') {
      if (currentlyMatching) {
        // Remove if record was deleted
        mutableMatchingRecordSet.delete(record)
        appended.delete(record)
        hasRemovals = true
        shouldEmit = true
      }
      return
    }

    const matches = matcher(record._raw)

    if (currentlyMatching && !matches) {
      // Remove if doesn't match anymore
      mutableMatchingRecordSet.delete(record)
      appended.delete(record)
      hasRemovals = true
      shouldEmit = true
    } else if (matches && !currentlyMatching) {
      // Add if should be included but isn't
      mutableMatchingRecordSet.add(record)
      appended.set(record, true)
      shouldEmit = true
    }
  })

  if (hasRemovals) {
    // Drop records that no longer match, and records that will be re-appended at the end
    let writeIndex = 0
    for (let readIndex = 0; readIndex < mutableMatchingRecords.length; readIndex += 1) {
      const record = mutableMatchingRecords[readIndex]
      if (mutableMatchingRecordSet.has(record) && !appended.has(record)) {
        mutableMatchingRecords[writeIndex] = record
        writeIndex += 1
      }
    }
    mutableMatchingRecords.length = writeIndex
  }

  appended.forEach((_, record) => {
    mutableMatchingRecords.push(record)
  })

  return shouldEmit
}
