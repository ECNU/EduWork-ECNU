# ChatECNU platform entry points

[中文](README.md)

Adds time-limited announcements and embedded Studio workbenches to the institution edition of EduWork. Open workbenches from the right sidebar’s new-tab page, using its resize, maximize and tab-close controls. Forms, tasks and previews are supplied by ChatECNU's web application.

Expired announcements disappear automatically. Dismissals are scoped to the account and announcement version; updated announcements may reappear. No announcements means no reserved space.

## Report a problem to the institution

The school desktop edition shows Report to school under Settings → About → Diagnostics by default. The app generates the summary and submits a report only after you enter a description, give consent and confirm. Opening or cancelling the dialog sends nothing. You can still export a diagnostic archive locally.

The summary includes versions, operating states, selected error codes and HTTP status codes derived from the local diagnostic archive. It excludes original log lines, configuration contents, conversations and documents. Keep passwords and sensitive information out of the description. A report ID confirms submission. Attachment checks are separate.

When available, the report also includes recent failure times, sources, startup or runtime phases, exit codes or signals, selected error indicators and memory usage samples. Samples can predate the failure. Start times from older logs only indicate when the app started. Process IDs, raw crash reports and memory dumps are excluded. Older clients can still submit reports without this summary.

Manual retries reuse the original description, attachment and idempotency key. At most one pending report per account and ten in total are held in process memory for up to 24 hours. Discarding a local draft has no effect on submitted data.

## Enable

This is an optional institution component. It requires the OIDC Host-only `accountAuthorization` / `accountUserInfo` / `authorizedFetch` methods and desktop `desktopServices.embedded`. The announcement banner also needs the `main.top` layout slot. DSH 0.3.0-rc.5 does not ship that slot; local verification uses an explicit layout adapter, not a published SDK capability.

The school edition sets `diagnosticReports` to `true`. Set it to `false` to hide the action. Upgrades preserve this choice. Reporting requires the About extension point, native diagnostic export and same-origin HTTPS services. A school sign-in must have both `diagnostics.read` and `diagnostics.write`. Sign in again to authorize missing permissions. Only the local owner can submit. No agent tool is provided.

Use assembly ID `ecnu-platform` and package `@chatecnu-work/dsh-ecnu-platform`. Configure the organization and environment explicitly:

```json
{
  "profileID": "school",
  "origin": "https://chat.example.edu",
  "announcements": true,
  "applications": true,
  "diagnosticReports": true,
  "downloadOrigins": []
}
```

Without `origin` / `profileID`, no service connection is made. Use `applications: false` for announcements only. Legacy empty arrays remain disabled; nonempty arrays only enable Studios and no longer filter business IDs. Production requires HTTPS; local HTTP requires `allowInsecureDevelopment: true`. Add exact HTTPS `downloadOrigins` only when cross-origin downloads are necessary.

Announcements use the existing `worker.bootstrap.read` scope. The trusted Host queries `GET /api/worker/v1/embed/studios` with the current school login, without an additional discovery scope. The server alone determines visible Studios. The client neither filters by `required_scopes` nor embeds business IDs, names, or unauthorized placeholders. Ticket permissions remain server-enforced; OAuth changes use existing school sign-in.

Names, plain-text descriptions, relative entries and order come from the directory; entries share a generic Studio icon. New IDs following `chatecnu.embed.v1` and the official same-origin embedded route need no client business allowlist. Refresh on login, account changes and foregrounding; replace on success and remove withdrawn pages. Responses stay in account-scoped memory only. Transient errors retain the previous snapshot; 401/403 clear it, 403 stops automatic retries, and logout/account switching clears it immediately.

## Boundaries

- Only the local owner UI can use the bridge, not Agents or remote collaborators.
- OAuth credentials remain on the Host / secure storage. The page receives only a target/challenge-bound ticket. Its ready identity must match the verified school account.
- The page's `userid` is checked against UserInfo's `preferred_username`. UserInfo must first match the current login's `sub`; late responses after logout or account switching are discarded. OIDC `sub` may be pairwise and must not be treated as a school account number.
- Workbenches have temporary isolated cookies/storage, separate from ordinary and Agent browsers. Collapsing the sidebar and switching tabs or chats preserve the page; closing the last tab for that workbench, logout or account switching clears it.
- Opening connects automatically. A transient connection failure receives one automatic retry; further failure shows Retry. Missing authorization or a disabled account does not trigger retries. Controls inside the web application remain owned by that application; the client does not alter its remote DOM.
- Closing a workbench does not cancel submitted cloud tasks. No separate local task library or shared history with the Agent music tool is implemented.
- Downloads use the desktop save flow; external links open in the system browser. The page gets no arbitrary URL, script execution or local-file-read bridge.

## Development checks

Run `node --test test/*.test.mjs` against pinned DSH 0.3.0-rc.5 dependencies and build with the prepared project compiler using `tsdown`. UI checks use `test/check-browser.mjs`, with `EDUWORK_TEST_RUNTIME`, `EDUWORK_UI_TEST_DEPS` and `EDUWORK_TEST_OUTPUT` selecting dependencies and an isolated output directory. Tests use synthetic data.

Actual environments still require acceptance of school reauthorization, ticket consumption, PDF/audio uploads, previews and downloads, session expiry and logout. Source completion, synthetic checks, live acceptance and desktop release are distinct states.
