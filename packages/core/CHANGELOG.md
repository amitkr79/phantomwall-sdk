# @phantomwall/core

## 0.1.2

### Patch Changes

- be9d8bc: - `@phantomwall/core`: make `header_order_anomaly` platform-agnostic by skipping header-order scoring when headers are alphabetically sorted (Fetch API `Headers()`) or proxied without hop-by-hop `connection` (`x-forwarded-for` present without `connection`), preventing false-positive `score=70` (`degrade`) on real browsers across any host or reverse proxy.
