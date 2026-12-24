# School browser settings binding

[中文](README.md)

Keep the existing `ecnu-browser` and `ecnu-browser-use` instances, configuration paths and activation preferences. The browser implementation comes from the pinned public `@eduwork/dsh-browser-upstream`. This adapter only binds the frontend settings to the active `ecnu-browser` instance.

`overlay/` is a partial overlay merged by the existing product assembler, **not a standalone plugin package**. It contains exactly the original `package.json` and `lib/sidebar-client.js` with one constant changed. The assembler preserves the public Host and `src/client.ts`, then compiles the client using the adapted helper. Published npm packages, public source and user configuration remain unchanged.

```sh
node edition/adapters/browser/build.mjs --core /path/to/pinned-core
node edition/adapters/browser/build.mjs --core /path/to/pinned-core --check
```

`upstream-lock.json` fixes the input hashes and the source anchor must occur exactly once. Review changed upstream inputs before updating the lock. Product tests verify the exact overlay file set, the compiled client binding and unchanged Host files. Desktop acceptance additionally covers the settings row, width switching, scaling and preservation of page state.
