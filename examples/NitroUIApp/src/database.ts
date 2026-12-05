import { Database } from 'nitromelondb'
import SQLiteAdapter from 'nitromelondb/adapters/sqlite'
import { Note } from './model/Note'
import { schema } from './model/schema'

// The same SQLiteAdapter as on React Native. nitromelondb-nitro-ui/bundler points its native layer
// at the Nitro v1 module.
const adapter = new SQLiteAdapter({
  schema,
  dbName: 'nitroui-notes',
  onSetUpError: (error) => {
    console.error('Database setup failed', error)
  },
})

export const database = new Database({ adapter, modelClasses: [Note] })
