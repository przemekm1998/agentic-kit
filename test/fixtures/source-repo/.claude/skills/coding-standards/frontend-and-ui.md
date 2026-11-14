# Frontend and UI

Tailwind v4 + shadcn/ui (radix-ui, cva). Primitives live in `app/components/ui/`; feature components in `app/components/`.

- **shadcn**: compose from `~/components/ui/*` (`Card`, `Button`, `Tabs`, ...) before writing raw markup. Add variants with `cva` in the primitive, not ad-hoc class strings at call sites. Use theme tokens (`text-muted-foreground`, `bg-primary`) over raw colors.
- **Page layout**: top-level wrapper `mx-auto max-w-3xl p-6 lg:p-8` (widen `max-w-*` for dashboards and lists).
- **Prices**: stored as cents. Render with `formatPrice(cents)` from `~/lib/utils` (`0`/null → "Free", else "$X.XX"). Do the arithmetic on cents, format last.
- **Class names**: merge with `cn(...)` from `~/lib/utils` whenever a component accepts a `className` or combines conditional classes.
- **Icons**: `lucide-react`; size with `size-4`.
- **Feedback**: `toast` from `sonner` for action errors.
