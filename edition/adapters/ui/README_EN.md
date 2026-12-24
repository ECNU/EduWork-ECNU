# School UI adapters

[中文](README.md)

These school-only derivatives retain the DSH 0.3.0-rc.5 layout, workspace, shortcut and session behavior. They add `main.top` for active announcements, `sidebar.workspaces.content` for cloud navigation below local workspaces, and `sidebar.workspaces.group.actions` for project binding indicators. Cloud navigation can opt into the existing outer sidebar scrollport; the collapsed rail retains its original behavior.

All changes live in `patches.mjs`. The builder produces separate `@chatecnu-work/dsh-ecnu-ui-layout` and `@chatecnu-work/dsh-ecnu-ui-workspace` packages. School composition disables the original two UI entries. Official npm files, public-core source and locks remain unchanged. The adapter contains no service endpoints, authentication, entitlement decisions or business data.

## Build and verify

Run `npm ci --ignore-scripts` in this directory, then:

```sh
node build.mjs --runtime /path/to/pinned-runtime
node build.mjs --runtime /path/to/pinned-runtime --check
```

Use the locked official 0.3.0-rc.5 npm Runtime. Every consumed source input and the compiler version is verified; changed inputs or anchors fail the build. A new DSH version requires qualification. Generated artifacts live in `edition/plugins/ecnu-ui-*` and are consumed directly by product assembly.

Remove these adapters, their two packages and composition entries when equivalent official extension points become available. No public-core API or npm package is replaced.

The workspace plugin reuses the official Host navigation config to sync the recent session limit. This directory also pins the cloud reader's Markdown parser and copies the browser-compatible JSZip build and licenses to the school diagnostics plugin. Local archive generation is independent of other plugins' private dependencies.
