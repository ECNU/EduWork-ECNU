# ChatECNU platform announcements

[中文](README.md)

Displays active ChatECNU announcements visible to the current school account. Empty results reserve no space. Dismissal preferences are account- and version-scoped, so updated notices can reappear. Content is plain text, never executable HTML.

## Enable

This optional source plugin is not assembled by default. Its assembly ID is `ecnu-platform`, package `@chatecnu-work/dsh-ecnu-platform`.

```json
{
  "profileID": "school",
  "origin": "https://chat.example.edu",
  "announcements": true
}
```

The distribution supplies the environment and school login. Missing configuration disables connection. Production requires HTTPS; development HTTP requires explicit `allowInsecureDevelopment: true`. The fixed announcement read reuses OIDC Host-only `accountIdentity` and `authorizedFetch`, and the existing `worker.bootstrap.read` permission. It adds neither authorization UI nor Agent tools.

The banner requires the `main.top` layout slot, which DSH 0.2.2-rc.3 does not ship. Without it the banner is not mounted. Release assembly must first provide this generic slot; local layout experiments are not published SDK support. This PR contains no layout patch.

## Behavior and checks

Reads are account-scoped and coalesced. Expiry uses server time, and the client continuously hides expired notices. Successful empty results clear the snapshot; transient errors retain only still-active notices in the current account's memory. Logout and account changes clear it. Dismissal updates local preferences only.

Run `node --test test/*.test.mjs` against pinned RC3 dependencies and compile with the prepared `tsdown`. `test/check-browser.mjs` takes `EDUWORK_TEST_RUNTIME`, `EDUWORK_UI_TEST_DEPS` and `EDUWORK_TEST_OUTPUT` for isolated headless checks. Tests use synthetic data; live services and the final desktop release require separate acceptance.
