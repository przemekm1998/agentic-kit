---
name: coding-standards
description: Coding standards for this repo. Use before writing or editing TypeScript, the Drizzle schema, services and their tests, React Router routes and forms, or UI components.
---

# Coding standards

Read the file for each branch your change touches. Done when every matching file has been read and the change follows it.

| Branch | File |
| --- | --- |
| Any TypeScript: function signatures, types | [typescript.md](typescript.md) |
| `app/db/schema.ts`, migrations: ids, timestamps, booleans, soft deletes, prices, the `db` instance | [database.md](database.md) |
| `app/services/*`, `*.test.ts`: service result pattern, vitest setup, mocking | [services-and-testing.md](services-and-testing.md) |
| `app/routes/*`: loaders, actions, form validation, discriminated unions, auth | [routes-and-forms.md](routes-and-forms.md) |
| `app/components/*`: shadcn layout, `formatPrice`, `cn` | [frontend-and-ui.md](frontend-and-ui.md) |
