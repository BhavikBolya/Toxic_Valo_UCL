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

## Shared predictions

Shared predictions use Firebase Authentication and Firestore's web SDK. Google sign-in is required; the app no longer uses the unauthenticated `/api/db` proxy.

### Firebase setup

1. In Firebase Console, enable **Authentication → Google** and register a Firebase Web App.
2. Add the Web App's values to Vercel (Production and Preview as needed). For local development, put the same values in an ignored `.env.local` file:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_APP_ID`
3. Add the production Vercel domain under **Authentication → Settings → Authorized domains**.
4. Publish the rules from [firestore.rules](firestore.rules) in **Firestore → Rules**.
5. Each of the eight members signs in once. In **Authentication → Users**, copy that account's UID. In Firestore, create `ucl_users/{UID}` with a string field `name` whose value is that member's exact app name (Katkar, Kenkre, Samar, Sharvil, Dev, Bhavik, Hrishil, or Shiuu). Do not let members write this collection themselves.
6. Redeploy after changing Vercel variables. The first prediction creates a document in `ucl_predictions`; the old `ucl/ucl_preds` document is not used by the new version.

Only allowlisted accounts can read the group predictions. Each member can create one immutable prediction document per match; Firestore rules reject edits and deletes. Do not replace the provided rules with public read/write rules.

Firebase Web App configuration values are intended to be used in the browser. Do not put service-account credentials or private keys in `VITE_*` variables.
The old server-only `FIREBASE_PROJECT_ID` setting may remain in Vercel, but this version uses the four `VITE_FIREBASE_*` settings above.

## Run locally

```powershell
npm install
npm run dev -- --host 127.0.0.1
```

No `.env` file is needed for live UCL data.

## Tests

Run the scoring and prediction-document mapping tests with:

```powershell
npm test
```

The suite covers match-result and exact-score points, scorer matching, grand-slam multipliers, and validation of Firestore prediction records.
