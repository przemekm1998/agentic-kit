# TypeScript

## Function signatures

Take one options object once a function has more than 2 parameters. Name the type inline or as a `type` next to the function.

```ts
// 3+ params: object
createPurchase({ userId, courseId, pricePaid, country });

// ≤ 2 params: positional
isUserEnrolled(userId, courseId);
```

Existing positional services (`createPurchase(userId, courseId, price, country)`) stay as they are until touched; convert when you change their signature.
