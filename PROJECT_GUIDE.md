# UCL Predictor: Project and Handoff Guide

This document is the implementation-oriented map of the repository. It is intended to help a new developer or AI assistant understand the app, trace its important flows, run checks, deploy safely, and prioritize follow-up work.

## 1. Product and current state

UCL Predictor is a small React application for eight named friends. It shows UEFA Champions League fixtures, scores, standings, and club squads; lets each friend submit one locked prediction per match; and calculates a shared leaderboard.

The production URL supplied by the owner is `https://toxic-valo-ucl.vercel.app/`.

The current architecture is:

- **Frontend:** React 18 + TypeScript, built with Vite.
- **Football data:** public, unofficial ESPN soccer endpoints, accessed through a server API proxy.
- **Authentication:** reusable per-friend codes, verified on the server. There is no Google/Firebase browser authentication.
- **Sessions:** signed HTTP-only cookie with a rolling 400-day lifetime; authenticated API activity and a daily foreground-app check renew it.
- **Prediction storage:** Firestore accessed only by the Firebase Admin SDK in server functions.
- **Hosting:** Vercel static frontend plus auto-discovered functions under `api/`.

The browser must never receive the Firebase service-account JSON, session secret, or member-code mapping. Firestore rules deny all direct client access; the server API is the trusted boundary.

## 2. Architecture at a glance

```text
Browser (React)
  ├─ UCL data ── GET /api/espn ── Vercel function ── ESPN public endpoints
  │                └─ localStorage cache for previously fetched UCL data
  ├─ sign-in/out ─ POST/GET /api/auth ── Vercel function
  │                                      ├─ Firestore rate-limit records
  │                                      └─ signed HTTP-only session cookie
  └─ shared predictions ─ GET/POST /api/db ── Vercel function ── Firestore

Firestore Rules: deny browser reads and writes.
Firebase Admin: server-side access only; Admin SDK bypasses Firestore Rules.
```

In local development, the Vite middleware in `vite.config.ts` adapts `/api/espn`, `/api/auth`, and `/api/db` to the same handlers used by Vercel.

## 3. File map

### Root files

| File | Responsibility |
|---|---|
| `README.md` | User-facing setup, environment variables, live-data provider, and basic run/test instructions. |
| `PROJECT_GUIDE.md` | This deeper architecture, review, and future-work handoff. |
| `package.json` / `package-lock.json` | Scripts and pinned dependency graph. `npm test` uses `tsx --test` so Node-style ESM tests can load TypeScript modules. |
| `tsconfig.json` | Strict TypeScript checking for `src/`, `api/`, `server/`, and `vite.config.ts`. |
| `vite.config.ts` | Vite/React setup and local middleware that runs the API handlers during development. |
| `index.html` | Browser document shell. It mounts `src/main.tsx` into `#root`. |
| `firestore.rules` | Denies every client-side Firestore read/write. Publish these rules in Firebase. |
| `.gitignore` | Excludes dependencies, build output, Vercel files, and local environment files. |

### Frontend: `src/`

| File | Responsibility |
|---|---|
| `main.tsx` | React entry point; renders `App` in `React.StrictMode`. |
| `App.tsx` | Main screen and UI state: session restore/renewal, friend-code login/logout, season selection, fixture refresh, prediction form, shared prediction load/save, match details, standings, and season-specific leaderboard. |
| `football.ts` | UCL client-side types, current-season calculation, API calls to `/api/espn`, localStorage caching/fallback, and grouping of squad players by position. |
| `scoring.ts` | Pure scoring implementation: maps finished-match outcomes and actual scorers to points. |
| `predictions.ts` | Prediction types, key/document-ID helpers, strict prediction validation, and Firestore-document-to-app-map conversion. |
| `storage.ts` | Browser adapter for `/api/db`; sends and receives all predictions or one match's predictions and turns non-JSON server errors into readable messages. It is not a local prediction-storage fallback. |
| `users.ts` | Canonical friend-name list and display colors. The server uses this list to allow only the known names. |

### Server functions: `api/`

| File | Responsibility |
|---|---|
| `auth.ts` | `GET` checks and renews the session; `POST` handles login/logout, same-origin check, input validation, rate limiting, friend-code verification, and cookie issue/clear. |
| `db.ts` | Authenticated prediction read/write endpoint. Renews valid sessions, validates data, adds a season tag to legacy records on first read, and only creates immutable picks for the session's own name. |
| `espn.ts` | ESPN proxy for season-specific fixtures, teams, standings, rosters, and match scorer events. Adds public cache headers and maps provider payloads to app types, including squad position and jersey fields. |

### Server helpers: `server/`

| File | Responsibility |
|---|---|
| `firebaseAdmin.ts` | Lazy singleton Firebase Admin/Firestore initialization from server environment variables. |
| `http.ts` | Shared API request/response types, header lookup, and same-origin validation. |
| `invites.ts` | Parses and validates `UCL_MEMBER_CODES` and compares a supplied code in constant time. Codes are reusable and are not written to Firestore. |
| `rateLimit.ts` | Firestore-backed limit of 30 login attempts per IP per 15-minute window. |
| `fixture.ts` | Fetches and validates the current ESPN UCL fixture kickoff/team data for server-side prediction deadline checks. |
| `session.ts` | HMAC-signed 400-day session token creation/validation and HTTP-only cookie helpers. |

**ESM deployment note:** API/server modules use explicit `.js` specifiers for local imports even though source files are `.ts`. Vercel executes the generated JavaScript as Node ESM; extensionless or `.ts` local imports previously caused production `ERR_MODULE_NOT_FOUND`. Preserve this convention when editing server imports. `tsx` resolves these paths for tests; Vite resolves them for the browser build.

### Tests: `test/`

| File | Coverage |
|---|---|
| `scoring.test.mjs` | Finished/live gate, result points, exact-score bonus, draws, scorer matching, duplicate scorer handling, and Grand Slam. |
| `predictions.test.mjs` | Prediction-document mapping, season-option filtering, and rejection of malformed, misnamed, or score-inconsistent records. |
| `session.test.mjs` | Valid session acceptance, 400-day cookie/token lifetime and security flags, payload tampering rejection, and expiry rejection. |
| `fixture.test.mjs` | ESPN fixture-summary parsing, malformed data rejection, and timezone-independent kickoff cutoff behavior. |
| `espn.test.mjs` | Historical standings requests and season isolation for archived fixture data. |
| `invites.test.mjs` | Reusable-code sign-in behavior and rejection of incorrect name/code pairs. |
| `squad.test.mjs` | Position-order grouping and fallback for unknown roster positions. |

## 4. Core data flow

### 4.1 Loading live football data

1. `App` defaults to `currentUclSeason()` and refreshes the selected season's data every five minutes while the page is open.
2. `currentUclSeason()` treats July–December UTC as the season start year and January–June as the preceding year.
3. The global season selector offers the active season and any previous season with stored predictions. `football.ts` requests fixture, standings, and team resources from `/api/espn` in parallel for the selected season.
4. `api/espn.ts` talks to ESPN. It maps the provider's raw structures to:
   - `UclTeam`: IDs, display name, abbreviation, country placeholder, logo.
   - `UclMatch`: provider fixture ID, home/away IDs, UTC date, stage, status, nullable scores.
   - `UclStanding`: rank and played/win/draw/loss/goal/points fields.
   - `SquadPlayer`: player ID, display name, position label/abbreviation, and jersey number. ESPN's raw roster response also carries other public profile/statistics fields, which the app does not forward.
5. The fixtures resource obtains the UCL team list and calls each team's season schedule. It adds a rolling 30-day scoreboard discovery only for the active season, because ESPN team schedules can omit announced future matches; events are filtered by ESPN season year before merging. Event IDs are used to deduplicate fixtures.
6. The standings resource passes the selected season to ESPN. API responses use `s-maxage` and `stale-while-revalidate`; the browser separately caches resources in localStorage. Browser TTLs are 30 minutes for fixtures, 6 hours for standings, 24 hours for teams/squads, and 30 days for scorer events.
7. When a network request fails but a browser cache exists, `football.ts` returns the cached value even if it is older than its normal TTL. The `lastUpdated` timestamp reflects the cached snapshot.

ESPN's endpoints are public and unofficial, not a contracted or versioned API. Their availability and response schema can change.

The roster request uses the versioned proxy resource `squad-v2` so old browser/CDN cache entries containing name-only arrays are not read as the new position-aware roster format. Positions are grouped in goalkeeper, defender, midfielder, forward, other order; missing/unknown provider values are kept under Other.

### 4.2 Friend-code sign-in

`UCL_MEMBER_CODES` is a JSON object whose keys must match the eight names in `src/users.ts`. Each code must be nonempty, at most 128 characters, and unique. A member can reuse the same code on any number of devices.

On `POST /api/auth` login:

1. The endpoint requires a JSON body, one allowed name, a code, and a same-origin request.
2. It creates a signed session token, records a rate-limit attempt, and verifies the submitted code against the configured code.
3. If the code is valid, it sets an `HttpOnly`, `SameSite=Strict`, `Path=/`, 400-day cookie; `Secure` is added in production.
4. The `GET /api/auth` session check and authenticated `/api/db` requests issue a fresh signed cookie. While signed in, the app also checks `/api/auth` daily and when its browser tab becomes visible again.

The cookie contains a base64url JSON payload with the name and expiry, plus an HMAC-SHA256 signature from `UCL_SESSION_SECRET`. The server validates the signature, name, and expiry before accepting it. Every browser/device has its own cookie. Logging out of one device does not log the member out of other devices. After 400 days with no app activity, the member signs in again with the same reusable code. Browsers may clear cookies sooner, so indefinite storage cannot be guaranteed.

Login-attempt documents live in `ucl_login_attempts`; their IDs are SHA-256 hashes of the client IP. Expired windows are reset on the next attempt, but old IP documents are not automatically deleted.

Changing one member's code in Vercel prevents future sign-ins with the old code, but does not revoke already-issued sessions. Rotating `UCL_SESSION_SECRET` invalidates all members' sessions. The former `ucl_invite_redemptions` collection from the one-use implementation is no longer read or written; existing documents can remain without affecting sign-in.

### 4.3 Shared predictions

The client uses the compatibility key `ucl_preds`; it is not a browser localStorage key.

Prediction fields:

```text
{
  winner: string,    // home team ID, away team ID, or "draw"
  hs: number,        // predicted home score
  as: number,        // predicted away score
  scorers: [{ name, team, goals }],
  season: number,    // ESPN UCL season start year
  user: string,      // must equal the authenticated session name
  matchId: string,
  home: string,      // team ID
  away: string       // team ID
}
```

Firestore collection and IDs:

- `ucl_predictions/{matchId}_{user}` — one immutable prediction document per friend/match.
- `ucl_login_attempts/{sha256(clientIp)}` — current login-attempt window.

The former `ucl/ucl_preds` document is not migrated or read by this version. New predictions go only to `ucl_predictions`.

The scorer goal totals must match each team's predicted score separately. The app disables further scorer additions once a team reaches its predicted goals, and the server verifies the per-team totals before saving a new prediction. Existing locked records remain readable.

`GET /api/db?key=ucl_preds` requires a valid session and returns a JSON response whose `value` is itself a JSON-encoded prediction map. `storage.ts` parses that value. Adding `matchId` to the query asks Firestore for only that fixture's predictions (up to the eight known members); omitting it returns the full collection. Prediction documents created before season tagging are assigned the active season on first read; this is a metadata-only migration and does not change locked picks.

The season selector applies to fixtures, standings, and the leaderboard. New prediction documents store the ESPN season year and the server checks it against the official fixture summary. The leaderboard only totals fixtures for the selected season, never all seasons together. The active season is always listed; previous seasons appear only when at least one saved prediction has that season.

`POST /api/db` expects `{ action: "set", key: "ucl_preds", value: "<JSON prediction map>" }`. The server:

1. Verifies the session and same-origin request.
2. Validates the submitted records belonging to the signed-in name; other names are ignored.
3. Reads and validates the existing collection.
4. Requires exactly one new own prediction, verifies the fixture ID, season, and teams against ESPN's current UCL event summary, and rejects it unless the server received the request before the fixture kickoff.
5. Rejects edits to an existing prediction and writes via Firestore `create()` so simultaneous duplicate submissions cannot overwrite a record.

Firestore Admin bypasses Firestore Rules, so the endpoint's session, ownership, schema, and immutability checks are essential.

The deadline compares the ESPN ISO kickoff instant with server-side request receipt time; it does not trust a browser clock or client-provided kickoff. `Date` formatting in the UI converts the same ISO instant to each viewer's local timezone. If ESPN is unavailable or returns incomplete event data, saving fails closed with a retry message.

Every saved pick is visible to all authenticated members as soon as it is saved; picks are not hidden until the viewer submits or the match starts. Opening a match fetches that match's current picks and refreshes them every 60 seconds while the match remains open and the browser tab is visible. Opening the leaderboard fetches the complete map again. This avoids polling the full collection every minute, but it is polling rather than push/realtime delivery.

### 4.4 Scoring and leaderboard

`calculatePoints()` in `src/scoring.ts` returns `null` until the match is finished and has the score/event data required by its prediction. For a finished match:

- +1 for predicting the correct 90-minute outcome (home win, away win, or draw).
- +2 for predicting the exact 90-minute score. For matches that reach extra time, final scores are reduced by ESPN's period-3/4 goals before checking result and exact score.
- +1 for each correctly identified scorer, matching normalized player name and exact team ID. The scorer's predicted goal count does not add more points. Extra-time goals count; penalty-shootout kicks do not.
- For predictions where either team is predicted to score more than 3 and the predicted total is at least 5, each incorrectly identified scorer pick is worth -1 instead of 0. Both conditions must be true. The penalty applies before the Grand Slam multiplier.
- Grand Slam: if the 90-minute result and exact score are correct and every predicted scorer pick is correct (with at least one scorer pick), double the complete subtotal, including any high-score scorer penalties.

Example: exact 2–1 prediction + correct outcome = 3 points; one correctly identified scorer makes 4; Grand Slam doubles that to 8. On a 2–3-after-extra-time match with a 1–3 score after 90 minutes, the 1–3 prediction is used for score/result points while scorers from both regulation and extra time are eligible.

When the leaderboard is open, `App.tsx` fetches scorer events for finished fixtures with saved predictions, with at most three requests in flight. Opening a finished match also loads/retries that match's scorers. ESPN event responses use the existing 30-day cache. The scorer response includes period-aware extra-time goal counts; ET and high-score predictions wait for this response before scoring. If scorer requests fail, the leaderboard warns that scorer points may be incomplete and tells the user to open the affected match to retry.

## 5. Environment and deployment

The server expects these Vercel variables (Production, plus separate values for Preview if used):

- `FIREBASE_SERVICE_ACCOUNT_JSON` — complete server-side service-account JSON.
- `FIREBASE_PROJECT_ID` — must match the service account's project ID.
- `UCL_SESSION_SECRET` — random secret, at least 32 bytes.
- `UCL_MEMBER_CODES` — JSON mapping every canonical friend name to a unique code.

Never put these values in `VITE_*` variables, source files, commits, or chat. `VITE_*` values are browser-exposed. The old Firebase browser-auth variables are no longer used.

Firestore Rules must be published from `firestore.rules`. Create a dedicated service account with the Cloud Datastore User role rather than using a general-purpose credential where possible. Firebase quotas and Vercel free-tier limits still apply.

Vercel automatically discovers function files under `api/`; there is no `vercel.json` in this repository. A Vercel Preview deployment that uses the production Firebase variables still writes to production Firestore. To safely test writes in Preview, use a separate Firebase project/database and separate Preview environment variables.

## 6. Running and verifying

```powershell
npm install
npm run dev -- --host 127.0.0.1
npm test
npx tsc --noEmit
npm run build
npm audit
```

What each check proves:

- `npm test`: pure scoring, prediction mapping/validation, reusable-code checks, session-signature behavior, squad-position grouping, and season-specific ESPN behavior.
- `npx tsc --noEmit`: static type-check of frontend, API functions, server helpers, and Vite config.
- `npm run build`: Vite browser build only. It does **not** by itself prove Vercel's Node function packaging/runtime resolution.
- `npm audit`: known dependency advisories for the lockfile at check time.

Recent verification: tests, TypeScript checking, Vite build, and API bundle checks pass. The most recent recorded `npm audit` reported zero vulnerabilities. Production behavior still depends on the deployed environment variables and Firebase permissions.

## 7. Review findings and recommended next work

These are code-level observations, not claims that the current production deployment is failing.

### Implemented: enforce prediction deadlines on the server

`api/db.ts` validates the submitted fixture and teams against ESPN's current UCL event summary and rejects saves received at or after kickoff using server time. Postponed, canceled, suspended, malformed, or unverifiable events fail closed. The UI shows kickoff in each device's local timezone; `test/fixture.test.mjs` covers event parsing and timezone-independent cutoff comparisons.

### High priority: use high-entropy friend codes

Codes are compared in constant time, and attempts are rate-limited to 30 per IP per 15 minutes. Codes are reusable and configured as plaintext in Vercel's server-only environment variables; a weak code is easier to guess online, and anyone who can read the environment can impersonate that friend.

**Next step:** use long random codes (ideally at least 128 bits of randomness, encoded as readable text) and keep them private. If simple codes remain a requirement, treat them as convenience-only access protection, not strong identity proof.

### Medium priority: make partial ESPN fixture failures visible

The fixture loader catches individual team-schedule errors and continues with an empty list; scoreboard date failures are also ignored. This is resilient, but a response can look successful while silently missing fixtures.

**Next step:** report completeness/partial-failure metadata (without discarding usable fixtures), add a timeout and bounded concurrency, and surface a stale/partial-data notice in the UI.

### Medium priority: test the Vercel functions as functions

Current tests do not exercise Firestore writes or `/api/auth` and `/api/db` end to end. `espn.test.mjs` does exercise season-specific standings and fixture filtering with mocked ESPN responses. Vite's production build only builds the browser bundle; it did not catch the earlier server ESM import failures.

**Next step:** add a repeatable API bundle/import smoke check to CI, plus handler tests with mocked Firestore and ESPN responses. Keep one production smoke test for cookie, shared read, and one prediction write; use a separate Firebase project for safe writes.

### Lower priority / follow-up checks

- **Canceled/postponed status precedence:** fixture parsing treats generic `state === "post"` as finished before checking explicit postponed/canceled status names. Verify real ESPN payloads; if a canceled event has `state: "post"`, it will be misclassified.
- **Stale fallback visibility:** localStorage cache is returned on any fetch failure regardless of age. The timestamp is shown, but the UI does not clearly label the data as stale.
- **Dependency runtime metadata:** the local Node version observed during review was 24.11.1, while a transitive `@firebase/util` package declared Node `>=24.12.0` and produced an `EBADENGINE` warning during install. Builds/tests worked and audit was clean, but confirm Vercel's configured runtime meets the dependency engine requirement or select compatible dependency versions.
- **Provider schema assumptions:** ESPN response parsing uses several `any` values and assumes field names/status values. Keep a few sanitized real payload fixtures in tests so provider changes fail visibly.

## 8. Guidance for the next AI/developer

1. Read this guide and `README.md`; inspect the current deployment variables only through Vercel, never ask the owner to paste secrets into chat.
2. Preserve `.js` local import specifiers in `api/` and `server/` ESM modules. Verify the API bundle/runtime, not just `vite build`.
3. Before changing scoring, read `src/scoring.ts` and all cases in `test/scoring.test.mjs`; the scoring rules are deliberate and have been confirmed by the owner.
4. Keep predictions immutable unless the owner explicitly decides on an edit policy. Any change to lock timing must be enforced server-side.
5. When modifying ESPN parsing, test fixture statuses, standings, goalscorer attribution, missing fields, and partial upstream failures.
6. Run tests, type-check, build, and dependency audit after relevant changes. Do not treat successful local tests as proof that production secrets, Firebase permissions, or ESPN availability are configured correctly.
