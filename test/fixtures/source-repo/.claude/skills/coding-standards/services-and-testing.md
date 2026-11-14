# Services and testing

## Services (`app/services/<name>Service.ts`)

Synchronous Drizzle calls (`.get()`, `.all()`, `.run()`) on the shared `db`. Services own business rules; routes only parse input, check auth, and call them.

**Result pattern**: an operation that can fail for a reason the user should see returns a discriminated union and does not throw.

```ts
type RedeemResult =
  | { ok: true; enrollment: Enrollment }
  | { ok: false; error: string };
```

Throw only for programmer errors and impossible states. Callers branch on `result.ok`. Model: `redeemCoupon` in `couponService.ts`.

## Tests (`<name>Service.test.ts`, vitest)

Run with `pnpm test`. Each test file gets a fresh in-memory database from `createTestDb()` and base rows from `seedBaseData()` (`app/test/setup.ts`); the test db runs the real `drizzle/` migrations.

Mock the `db` module with a getter so `beforeEach` can swap in a new database, and import the service after the mock:

```ts
let testDb: ReturnType<typeof createTestDb>;
vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));
import { rateCourse } from "./ratingService";

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
});
```

Test against the real test database. Mock only other modules that reach outside the process. Test both arms of every result union.
