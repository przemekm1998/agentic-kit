# Database

Drizzle + better-sqlite3. Schema in `app/db/schema.ts`. After a schema change run `pnpm db:generate` and commit the generated `drizzle/` files.

- **ids**: `integer("id").primaryKey({ autoIncrement: true })`. Foreign keys `.references(() => table.id)`, named `<entity>Id` in TS, `<entity>_id` in SQL.
- **timestamps**: ISO-8601 strings, never epoch numbers.
  ```ts
  createdAt: text("created_at").notNull().$defaultFn(() => new Date().toISOString()),
  ```
  Mutable rows also carry `updatedAt` and set it on every update.
- **booleans**: `integer("is_correct", { mode: "boolean" })`, named `isX` / `xEnabled`, always `.notNull()` with a default or explicit value.
- **soft deletes**: nullable `deletedAt` text column (ISO string). `null` means live. Every read of a soft-deletable table filters `isNull(table.deletedAt)`. Delete by setting `deletedAt`, never `db.delete`, on user-owned content.
- **prices**: integer cents (`price`, `pricePaid`). Convert to dollars only at display via `formatPrice` ([frontend-and-ui.md](frontend-and-ui.md)).
- **enums**: TS `enum` exported from `schema.ts`, stored as `text(...).$type<Enum>()`.
- **db instance**: `import { db } from "~/db"`. Services import it directly; tests replace it ([services-and-testing.md](services-and-testing.md)).
