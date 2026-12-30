# UCL Predictor

A React app for a small group to predict UEFA Champions League matches and compare scores.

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

## Shared predictions and friend-code sign-in

The app uses Firebase Admin on the server to store shared predictions in Firestore. Friends choose their app name and redeem a unique one-time code. The browser receives a signed, HTTP-only session cookie; it never receives Firebase service-account credentials. A code is permanently consumed after a successful sign-in.

### Firebase and Vercel setup

1. Keep the existing Firebase project and Firestore database. In Firestore **Rules**, publish [firestore.rules](firestore.rules). These rules deny all direct browser access; only the authenticated server API uses the Firebase Admin SDK.
2. In Google Cloud Console, create a dedicated service account for this app and grant it the **Cloud Datastore User** role. Create a JSON key for that service account and store it privately. Do not commit the JSON file.
3. Add these server-only environment variables in Vercel for Production (and Preview if you use it):
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: the complete service-account JSON object.
   - `FIREBASE_PROJECT_ID`: the same project ID as in that JSON.
   - `UCL_SESSION_SECRET`: a random secret of at least 32 bytes. Generate one locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   - `UCL_MEMBER_CODES`: a JSON object with one unique code for each exact app name: `Katkar`, `Kenkre`, `Samar`, `Sharvil`, `Dev`, `Bhavik`, `Hrishil`, and `Shiuu`. Example shape (replace every placeholder with a different private code):
     `{"Katkar":"replace-me-1","Kenkre":"replace-me-2","Samar":"replace-me-3","Sharvil":"replace-me-4","Dev":"replace-me-5","Bhavik":"replace-me-6","Hrishil":"replace-me-7","Shiuu":"replace-me-8"}`
4. Redeploy after setting or changing environment variables. Share each friend only their matching name and code, privately. The server stores hashes of redeemed codes, not the codes themselves.
5. A successfully redeemed code cannot be reused. If someone loses access after their 30-day session expires, set a new unique code for that name in `UCL_MEMBER_CODES` and redeploy; never reuse an old code.

Do not put these secrets in `VITE_*` variables, `.env` files committed to Git, chat messages, or source code. The app rate-limits sign-in attempts and rejects cross-origin login requests. Firebase's free quotas and Vercel's free-tier limits still apply.
The old `VITE_FIREBASE_*` browser variables are no longer used and can be removed from Vercel.

### Local development

The local Vite server adapts `/api/auth`, `/api/db`, and `/api/espn` to the same API handlers used by Vercel. For sign-in and shared predictions, configure the four server-only variables above in an ignored `.env.local` file. No Firebase browser configuration is needed. Without the server credentials, live UCL data still works, but sign-in and shared predictions will report a configuration error.

```powershell
npm install
npm run dev -- --host 127.0.0.1
```

## Tests

Run the scoring and prediction validation tests with:

```powershell
npm test
```
