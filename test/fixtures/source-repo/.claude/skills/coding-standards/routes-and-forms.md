# Routes and forms

React Router v7 framework mode. Routes are registered in `app/routes.ts` and typed through generated `./+types/<file>` (`Route.LoaderArgs`, `Route.ActionArgs`, `Route.ComponentProps`). Run `pnpm typecheck` to regenerate types.

## Loaders and actions

- Fetch data in `loader`, mutate in `action`; the component reads `loaderData`.
- Missing or unauthorized resource: `throw data("Course not found.", { status: 404 })`. Redirects: `throw redirect(...)`.

## Validation

Validate every external input with zod through `~/lib/validation`:

- `parseParams(params, schema)` throws a 400 on failure.
- `parseFormData(formData, schema)` returns `{ success: true, data } | { success: false, errors }` (first message per field).
- `parseJsonBody(request, schema)` for JSON endpoints.

## Discriminated unions

A route action serving several forms posts a hidden `intent` field and parses it with `z.discriminatedUnion("intent", [...])`. Branch on `parsed.data.intent`; TypeScript narrows the remaining fields. Form numbers use `z.coerce.number()`. Model: `courses.$slug.purchase.tsx`.

## Auth

Identify the user with `getCurrentUserId(request)` from `~/lib/session`, in the loader and again in every action (an action is reachable without its loader).

- No user: `401` (or `redirect` to `/signup?redirectTo=...` for pages).
- Wrong role or not the owner: `403`.
- Ownership checks compare against the database row (`course.instructorId`), never a client-sent id.
