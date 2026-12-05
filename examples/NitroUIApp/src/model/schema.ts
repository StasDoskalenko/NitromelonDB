import { appSchema, tableSchema } from 'nitromelondb'

export const NOTES_TABLE = 'notes'

export const schema = appSchema({
  version: 1,
  tables: [
    tableSchema({
      name: NOTES_TABLE,
      columns: [
        { name: 'title', type: 'string' },
        { name: 'created_at', type: 'number' },
      ],
    }),
  ],
})
