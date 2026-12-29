---
"godmode": patch
---

`godmode ext create` now fails with a usage error when stdin is not an interactive terminal, instead of exiting 0 without writing anything, and rejects names that cannot be installed (built-in slugs, surrounding spaces, no leading letter or digit).

Correct the manifest format shown by `godmode ext install --help`: interfaces are declared under `interfaces:`.
