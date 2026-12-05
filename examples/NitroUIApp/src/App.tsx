import { useMemo } from 'react'
import { Q } from 'nitromelondb'
import { DatabaseProvider, useDatabase, useObservable } from 'nitromelondb/react'
import {
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  useColorScheme,
  useSafeAreaInsets,
  View,
} from 'nitro-ui-renderer'
import { database } from './database'
import type { Note } from './model/Note'
import { NOTES_TABLE } from './model/schema'

const LIST_LIMIT = 50

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}

function Button({ title, onPress }: { title: string; onPress: () => void }) {
  const gestures = useTap(onPress)
  return (
    <View
      style={{ cornerRadius: 10, background: 0x0a84ffff }}
      layout={{ paddingVertical: 10, paddingHorizontal: 14, marginRight: 8, marginBottom: 8 }}
      gestureRecognizers={gestures}
    >
      <Text color={0xffffffff}>{title}</Text>
    </View>
  )
}

function NoteRow({ note, color }: { note: Note; color: number }) {
  const db = useDatabase()
  const remove = useMemo(
    () => () => {
      db.write(() => note.destroyPermanently()).catch(console.error)
    },
    [db, note],
  )
  const gestures = useTap(remove)
  return (
    <View
      layout={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10 }}
      gestureRecognizers={gestures}
    >
      <Text color={color}>{note.title}</Text>
      <Text color={0x888888ff}>tap to delete</Text>
    </View>
  )
}

function NotesScreen() {
  const db = useDatabase()
  const insets = useSafeAreaInsets()
  const dark = useColorScheme() === 'dark'
  const textColor = dark ? 0xffffffff : 0x000000ff
  const notesCollection = db.get<Note>(NOTES_TABLE)

  const [count] = useObservable(
    useMemo(() => notesCollection.query().observeCount(), [notesCollection]),
    0,
  )
  const [notes] = useObservable(
    useMemo(
      () =>
        notesCollection
          .query(Q.sortBy('created_at', Q.desc), Q.take(LIST_LIMIT))
          .observeWithColumns(['title']),
      [notesCollection],
    ),
    [] as Note[],
  )

  const addNotes = (amount: number) => () => {
    const now = Date.now()
    db.write(async () => {
      const records = Array.from({ length: amount }, (_, i) =>
        notesCollection.prepareCreate((note) => {
          note.title = `Note ${count + i + 1}`
          note.createdAt = now + i
        }),
      )
      await db.batch(records)
    }).catch(console.error)
  }
  const deleteAll = () => {
    db.write(() => notesCollection.query().destroyAllPermanently()).catch(console.error)
  }

  return (
    <View
      style={{ background: dark ? 0x000000ff : 0xffffffff }}
      layout={{
        flex: 1,
        paddingTop: insets.top + 12,
        paddingHorizontal: 16,
        paddingBottom: insets.bottom,
      }}
    >
      <Text fontSize={28} color={textColor}>
        NitromelonDB on NitroUI
      </Text>
      <Text color={0x888888ff} layout={{ marginTop: 4, marginBottom: 12 }}>
        {`${count} notes in SQLite, no React Native`}
      </Text>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Button title="Add note" onPress={addNotes(1)} />
        <Button title="Add 1,000" onPress={addNotes(1000)} />
        <Button title="Delete all" onPress={deleteAll} />
      </View>
      <ScrollView layout={{ marginTop: 8 }}>
        <ScrollViewContent>
          {notes.map((note) => (
            <NoteRow key={note.id} note={note} color={textColor} />
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

export function App() {
  return (
    <DatabaseProvider database={database}>
      <NotesScreen />
    </DatabaseProvider>
  )
}
