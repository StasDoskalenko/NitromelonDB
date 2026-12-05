import { Model, columnName } from 'nitromelondb'
import { NOTES_TABLE } from './schema'

const title = columnName('title')
const createdAt = columnName('created_at')

// Plain accessors instead of `@text` / `@field`: they are what those decorators define, and they
// work under any compiler, so the example doesn't depend on NitroUI's decorator support.
export class Note extends Model {
  static table = NOTES_TABLE

  get title(): string {
    return this._getRaw(title) as string
  }

  set title(value: string) {
    this._setRaw(title, value)
  }

  get createdAt(): number {
    return this._getRaw(createdAt) as number
  }

  set createdAt(value: number) {
    this._setRaw(createdAt, value)
  }
}
