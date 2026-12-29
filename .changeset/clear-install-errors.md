---
"godmode": patch
---

Report an unknown extension name in one short message instead of npm's raw 404 output, and leave npm's update notices out of other install failures. When a schema fetch or introspection is rejected with 401 or 403 during install and the extension's auth variable is unset, name the variable to set.
