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

Set `FIREBASE_PROJECT_ID` in Vercel for shared Firestore prediction storage. Predictions are keyed by ESPN fixture ID. If shared storage is unavailable, the app uses the current browser as a device-only fallback.

The warning text `Storage API returned an invalid response` (or `Shared storage is not configured`) means the app is working, but shared predictions are not. It does not mean ESPN fixtures, standings, or squads are broken. Configure `FIREBASE_PROJECT_ID`, ensure the Firebase/Firestore database is in Native mode, and confirm the REST rules permit the `ucl/ucl_preds` and `ucl/ucl_matches` documents.

The group identity is a convenience selector, not authentication. The app is not designed to secure private or sensitive data.

## Run locally

```powershell
npm install
npm run dev -- --host 127.0.0.1
```

No `.env` file is needed for live UCL data.

## Tests

Run the scoring and prediction-storage tests with:

```powershell
npm test
```

The suite covers match-result and exact-score points, scorer matching, grand-slam multipliers, Firestore proxy request handling, and device-only fallback behavior.
