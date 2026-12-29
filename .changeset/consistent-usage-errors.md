---
"godmode": patch
---

More usage errors now exit with status 2. `godmode ext install`, `ext uninstall` and `ext update` without a name, and unknown flags such as `godmode <extension> api --bogus`, previously exited with 1; update scripts that check for that status.

`-h/--help` and `-v/--version` work as the first argument even when more arguments follow, and any other leading option is reported as unknown (status 2) instead of being looked up as an extension (status 3). `godmode ext` accepts `-g/--global` before or after the subcommand.
