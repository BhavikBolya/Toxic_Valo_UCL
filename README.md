# UCL Predictor

A React app for a small group to predict UEFA Champions League matches and compare scores.

For architecture, file responsibilities, review findings, and future-work guidance, see [PROJECT_GUIDE.md](./PROJECT_GUIDE.md).

## Live UCL data

This app uses ESPN's public UCL site endpoints. No API key or paid subscription is required.

- Fixtures and live scores: `https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard`
- Current standings: `https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings`
- Team list: `https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/teams`
- Club rosters: `https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/teams/{teamId}/roster`
- Match goals: `https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/summary?event={fixtureId}`

The server-side proxy is [api/espn.ts](api/espn.ts). It fetches the season's UCL team schedules, combines them into fixture records, and removes duplicate matches. No credentials are used or stored.

ESPN's endpoints are unofficial public endpoints. They are useful for a small free app but should be treated as an upstream dependency that can change. Monitor the provider endpoints and show cached data or an error instead of blocking the rest of the app.

## Refresh and caching

- Fixtures: 30-minute server and browser cache.
- Standings: 6-hour server and browser cache.
- Teams: 24-hour server and browser cache.
- Club rosters: 24-hour server and browser cache.
- Finished-match goalscorers: 30-day server and browser cache.
- The UI refreshes fixture data every 5 minutes while open.

Vercel caches successful responses through `s-maxage` and `stale-while-revalidate`. The browser keeps a separate backup cache. A provider outage can therefore preserve the last successful snapshot; a provider response with no prior snapshot shows an error without inventing match data.

### Squad positions and ESPN roster fields

The ESPN roster endpoint returns player identity and roster details, including player ID, display/full name, a position object (display name and abbreviation), jersey number, and additional public fields such as age, nationality, measurements, status/injury data, and statistics. The app only forwards the fields needed for this feature: player ID, name, position, position abbreviation, and jersey number. Squad pickers group players in goalkeeper, defender, midfielder, forward, then other order. ESPN can omit a position for some roster entries; those appear under **Other players**.

### Seasons and archived leaderboards

The season selector defaults to the active UCL season and lists only that season plus seasons that have saved predictions. The selected season applies to fixtures, standings, and the friends leaderboard; points are never added into a cross-season total. Existing predictions created before season tags are added to the active season the first time they are read, and new predictions store their ESPN season. A season appears in the archive once any friend has saved a prediction for it. Historical standings are requested from ESPN for the selected season, and historical fixture data is kept separate from current-season scoreboard results.

## Shared predictions and friend-code sign-in

The app uses Firebase Admin on the server to store shared predictions in Firestore. Each friend chooses their app name and enters their own reusable friend code. They can use the same code on their PC, phone, and other devices; each browser gets its own signed, HTTP-only session cookie. The browser never receives Firebase service-account credentials.

After a member locks a prediction, it is visible to every signed-in member. Opening a match loads its latest picks and refreshes them about once a minute while it remains open; opening the leaderboard reloads the full prediction list. This reveal rule means a member who has not submitted yet can see other members' locked picks.

Predictions must be submitted before the official kickoff. The save API checks ESPN's current UCL fixture time against the server's receipt time, so changing a device clock or being in a different country does not extend the deadline. Kickoff dates and times are displayed in each device's local timezone; the deadline is the same instant worldwide. If ESPN cannot verify a fixture's current kickoff, the app does not save that prediction and asks the user to retry.

### Firebase and Vercel setup

1. Keep the existing Firebase project and Firestore database. In Firestore **Rules**, publish [firestore.rules](firestore.rules). These rules deny all direct browser access; only the authenticated server API uses the Firebase Admin SDK.
2. In Google Cloud Console, create a dedicated service account for this app and grant it the **Cloud Datastore User** role. Create a JSON key for that service account and store it privately. Do not commit the JSON file.
3. Add these server-only environment variables in Vercel for Production (and Preview if you use it):
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: the complete service-account JSON object.
   - `FIREBASE_PROJECT_ID`: the same project ID as in that JSON.
   - `UCL_SESSION_SECRET`: a random secret of at least 32 bytes. Generate one locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   - `UCL_MEMBER_CODES`: a JSON object with one unique code for each exact app name: `Katkar`, `Kenkre`, `Samar`, `Sharvil`, `Dev`, `Bhavik`, `Hrishil`, and `Shiuu`. Example shape (replace every placeholder with a different private code):
     `{"Katkar":"replace-me-1","Kenkre":"replace-me-2","Samar":"replace-me-3","Sharvil":"replace-me-4","Dev":"replace-me-5","Bhavik":"replace-me-6","Hrishil":"replace-me-7","Shiuu":"replace-me-8"}`
4. Redeploy after setting or changing environment variables. Share each friend only their matching name and code, privately. Codes are reusable, so the same friend can sign in on multiple devices and again after a session expires.
5. Sessions use a rolling 400-day lifetime: authenticated prediction requests renew the cookie, and an open app renews it daily and when you return to its tab. After 400 days without app activity, sign in again with the same reusable code. Browsers can clear cookies sooner, so no browser login can be guaranteed literally forever. If a code is shared or exposed, replace that member's code in `UCL_MEMBER_CODES` and redeploy. Existing sessions continue until they expire; changing `UCL_SESSION_SECRET` invalidates every member's session.

Do not put these secrets in `VITE_*` variables, `.env` files committed to Git, chat messages, or source code. Because friend codes are reusable, choose long private codes rather than short, easy-to-guess words or numbers. The app rate-limits sign-in attempts and rejects cross-origin login requests. Firebase's free quotas and Vercel's free-tier limits still apply.
The old `VITE_FIREBASE_*` browser variables are no longer used and can be removed from Vercel.

### Local development

The local Vite server adapts `/api/auth`, `/api/db`, and `/api/espn` to the same API handlers used by Vercel. For sign-in and shared predictions, configure the four server-only variables above in an ignored `.env.local` file. No Firebase browser configuration is needed. Without the server credentials, live UCL data still works, but sign-in and shared predictions will report a configuration error.

```powershell
npm install
npm run dev -- --host 127.0.0.1
```

## Tests

Run the scoring, prediction validation, reusable-code, session, kickoff deadline, and historical ESPN season tests with:

```powershell
npm test
```
