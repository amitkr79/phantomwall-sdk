# @phantomwall/server

## 0.1.2

### Patch Changes

- Updated dependencies [be9d8bc]
  - @phantomwall/core@0.1.2

## 0.1.1

### Patch Changes

- 466134b: - `@phantomwall/poison`: preserve decimal trailing zeros when `roundToSamePrecision` is enabled, and only apply the 5-digit ZIP-code exclusion to non-decimal integers so prices like `$369.00` are poisoned.
  - `@phantomwall/server`: mark the Fastify plugin with `Symbol.for('skip-override')` so the `onRequest` hook applies to routes registered outside the plugin scope.
