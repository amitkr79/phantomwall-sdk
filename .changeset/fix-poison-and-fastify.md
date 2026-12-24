---
"@phantomwall/poison": patch
"@phantomwall/server": patch
---

- `@phantomwall/poison`: preserve decimal trailing zeros when `roundToSamePrecision` is enabled, and only apply the 5-digit ZIP-code exclusion to non-decimal integers so prices like `$369.00` are poisoned.
- `@phantomwall/server`: mark the Fastify plugin with `Symbol.for('skip-override')` so the `onRequest` hook applies to routes registered outside the plugin scope.
