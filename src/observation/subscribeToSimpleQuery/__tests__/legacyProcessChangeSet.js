// The pre-N-09 processChangeSet (indexOf + splice per changed record), kept only as a reference for
// the equivalence test and the benchmark. Not used by the library.
export default function legacyProcessChangeSet(changeSet, matcher, mutableMatchingRecords) {
  let shouldEmit = false
  changeSet.forEach((change) => {
    const { record, type } = change
    const index = mutableMatchingRecords.indexOf(record)
    const currentlyMatching = index > -1

    if (type === 'destroyed') {
      if (currentlyMatching) {
        mutableMatchingRecords.splice(index, 1)
        shouldEmit = true
      }
      return
    }

    const matches = matcher(record._raw)

    if (currentlyMatching && !matches) {
      mutableMatchingRecords.splice(index, 1)
      shouldEmit = true
    } else if (matches && !currentlyMatching) {
      mutableMatchingRecords.push(record)
      shouldEmit = true
    }
  })
  return shouldEmit
}
