import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import storage from "./storage";
import {
  currentUclSeason,
  fetchFixtureScorers,
  fetchTeamSquad,
  fetchUclData,
  groupSquadPlayers,
  type FixtureScorers,
  type GoalScorer,
  type SquadPlayer,
  type UclData,
  type UclMatch,
  type UclTeam,
} from "./football";
import { calculatePoints, actualResult } from "./scoring";
import { availablePredictionSeasons, predictionKey, type Predictions } from "./predictions";
import { COLORS, USERS } from "./users";

const EMPTY_DATA: UclData = { fixtures: [], teams: [], standings: [], season: currentUclSeason(), lastUpdated: 0 };
type View = "matches" | "standings" | "leaderboard";
type MatchTab = "upcoming" | "completed";

const panel: React.CSSProperties = {
  background: "rgba(255,255,255,.035)",
  border: "1px solid rgba(255,255,255,.07)",
  borderRadius: 12,
  padding: 14,
};
const button: React.CSSProperties = {
  background: "rgba(255,255,255,.05)",
  border: "1px solid rgba(255,255,255,.1)",
  borderRadius: 7,
  color: "#fff",
  padding: "8px 10px",
  cursor: "pointer",
};
const input: React.CSSProperties = {
  ...button,
  minWidth: 0,
  textAlign: "center",
  fontSize: 18,
  fontWeight: 800,
};

function TeamBadge({ team, size = 34 }: { team?: UclTeam; size?: number }) {
  if (!team) return <span style={{ width: size, height: size, flexShrink: 0 }} />;
  return team.logo
    ? <img src={team.logo} alt="" width={size} height={size} style={{ objectFit: "contain", flexShrink: 0 }} />
    : <span style={{ width: size, height: size, borderRadius: "50%", background: "#26346b", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: size * .3, fontWeight: 800, flexShrink: 0 }}>{team.code.slice(0, 3)}</span>;
}

function localDate(date: string): string {
  return new Date(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function localTime(date: string): string {
  return new Date(date).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

async function readApiResponse(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const details = text.trim().slice(0, 200);
    throw new Error(details
      ? `Server returned an unexpected response (${response.status}): ${details}`
      : `Server returned an empty response (${response.status}).`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Server returned an invalid response (${response.status}).`);
  }
  return value as Record<string, unknown>;
}

export default function App() {
  const activeSeason = currentUclSeason();
  const [user, setUser] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginName, setLoginName] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [view, setView] = useState<View>("matches");
  const [matchTab, setMatchTab] = useState<MatchTab>("upcoming");
  const [selectedSeason, setSelectedSeason] = useState(activeSeason);
  const [data, setData] = useState<UclData>(EMPTY_DATA);
  const [predictions, setPredictions] = useState<Predictions>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [footballError, setFootballError] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [sessionWarning, setSessionWarning] = useState("");
  const [selectedMatch, setSelectedMatch] = useState<string | null>(null);
  const [winner, setWinner] = useState("");
  const [homeScore, setHomeScore] = useState("");
  const [awayScore, setAwayScore] = useState("");
  const [scorers, setScorers] = useState<GoalScorer[]>([]);
  const [squadTeam, setSquadTeam] = useState<number | null>(null);
  const [squads, setSquads] = useState<Record<number, SquadPlayer[]>>({});
  const [squadLoading, setSquadLoading] = useState(false);
  const [scoreEvents, setScoreEvents] = useState<Record<string, FixtureScorers>>({});
  const [eventsError, setEventsError] = useState<Record<string, string>>({});
  const [toast, setToast] = useState("");
  const dataRequestVersion = useRef(0);
  const scoreEventRequests = useRef(new Set<string>());

  const teams = useMemo(() => new Map(data.teams.map((team) => [String(team.id), team])), [data.teams]);
  const refreshFootball = useCallback(async (force = false) => {
    const requestVersion = ++dataRequestVersion.current;
    if (force) setRefreshing(true);
    try {
      const fresh = await fetchUclData(selectedSeason, force);
      if (requestVersion !== dataRequestVersion.current) return;
      setData(fresh);
      setFootballError("");
    } catch (error) {
      if (requestVersion === dataRequestVersion.current) {
        setFootballError(error instanceof Error ? error.message : "Could not load live UCL data.");
      }
    } finally {
      if (requestVersion === dataRequestVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [selectedSeason]);
  const refreshSharedPredictions = useCallback(async (matchId?: string) => {
    const result = await storage.get("ucl_preds", matchId);
    const latest: Predictions = result.value ? JSON.parse(result.value) : {};
    setPredictions((current) => matchId ? { ...current, ...latest } : latest);
    setStorageWarning("");
  }, []);

  useEffect(() => {
    void refreshFootball();
    const interval = window.setInterval(() => void refreshFootball(), 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [refreshFootball]);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        const response = await fetch("/api/auth", { credentials: "same-origin" });
        if (response.status === 401) return;
        const body = await readApiResponse(response);
        if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Session check failed (${response.status}).`);
        if (typeof body.name !== "string" || !USERS.includes(body.name)) {
          throw new Error("The server returned an invalid session.");
        }
        if (!active) return;
        setUser(body.name);
        try {
          const result = await storage.get("ucl_preds");
          if (active && result.value) setPredictions(JSON.parse(result.value));
        } catch (error) {
          if (active) setStorageWarning(error instanceof Error ? error.message : "Could not load shared predictions.");
        }
      } catch (error) {
        if (active) setLoginError(error instanceof Error ? error.message : "Could not check the saved session.");
      } finally {
        if (active) setAuthLoading(false);
      }
    };
    void restoreSession();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const renewSession = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/auth", { credentials: "same-origin" });
        if (response.status === 401) {
          if (!active) return;
          setUser(null);
          setPredictions({});
          setSessionWarning("");
          setLoginError("Your session expired. Sign in with your friend code again.");
          return;
        }
        const body = await readApiResponse(response);
        if (!response.ok) {
          throw new Error(typeof body.error === "string" ? body.error : `Session refresh failed (${response.status}).`);
        }
        if (body.name !== user) throw new Error("The server returned a different session name.");
        if (active) setSessionWarning("");
      } catch (error) {
        if (active) setSessionWarning(error instanceof Error ? error.message : "Could not renew this device's session.");
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void renewSession();
    };
    const interval = window.setInterval(() => void renewSession(), 24 * 60 * 60 * 1000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [user]);

  const selected = data.fixtures.find((match) => match.id === selectedMatch);
  useEffect(() => {
    if (!user || view !== "matches" || !selectedMatch) return;
    let active = true;
    let inFlight = false;
    const refreshMatchPredictions = async () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        await refreshSharedPredictions(selectedMatch);
      } catch (error) {
        if (active) setStorageWarning(error instanceof Error ? error.message : "Could not refresh shared predictions.");
      } finally {
        inFlight = false;
      }
    };
    void refreshMatchPredictions();
    const interval = window.setInterval(() => void refreshMatchPredictions(), 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user, view, selectedMatch, refreshSharedPredictions]);

  const loadSquad = async (teamId: number) => {
    setSquadTeam(teamId);
    if (squads[teamId]) return;
    setSquadLoading(true);
    try {
      const players = await fetchTeamSquad(teamId);
      setSquads((current) => ({ ...current, [teamId]: players }));
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not load this club's squad.");
    } finally {
      setSquadLoading(false);
    }
  };

  useEffect(() => {
    if (!selected || selected.status !== "finished" || scoreEvents[selected.id] || scoreEventRequests.current.has(selected.id)) return;
    const matchId = selected.id;
    scoreEventRequests.current.add(matchId);
    void fetchFixtureScorers(selected.fixtureId)
      .then((goals) => {
        setScoreEvents((current) => ({ ...current, [matchId]: goals }));
        setEventsError((current) => {
          if (!current[matchId]) return current;
          const next = { ...current };
          delete next[matchId];
          return next;
        });
      })
      .catch((error: unknown) => {
        setEventsError((current) => ({ ...current, [matchId]: error instanceof Error ? error.message : "Goalscorers are unavailable." }));
      })
      .finally(() => scoreEventRequests.current.delete(matchId));
  }, [selected, scoreEvents]);

  useEffect(() => {
    if (view !== "leaderboard") return;
    let active = true;
    const pending = data.fixtures.filter((match) =>
      match.status === "finished" &&
      match.homeScore !== null &&
      match.awayScore !== null &&
      USERS.some((name) => predictions[predictionKey(match.id, name)]) &&
      !scoreEvents[match.id] &&
      !eventsError[match.id] &&
      !scoreEventRequests.current.has(match.id),
    );
    let nextIndex = 0;
    const loadNext = async () => {
      while (active && nextIndex < pending.length) {
        const match = pending[nextIndex];
        nextIndex += 1;
        if (scoreEventRequests.current.has(match.id)) continue;
        scoreEventRequests.current.add(match.id);
        try {
          const goals = await fetchFixtureScorers(match.fixtureId);
          setScoreEvents((current) => ({ ...current, [match.id]: goals }));
          setEventsError((current) => {
            if (!current[match.id]) return current;
            const next = { ...current };
            delete next[match.id];
            return next;
          });
        } catch (error) {
          setEventsError((current) => ({
            ...current,
            [match.id]: error instanceof Error ? error.message : "Goalscorers are unavailable.",
          }));
        } finally {
          scoreEventRequests.current.delete(match.id);
        }
      }
    };
    const workerCount = Math.min(Math.max(0, 3 - scoreEventRequests.current.size), pending.length);
    void Promise.all(Array.from({ length: workerCount }, () => loadNext()));
    return () => { active = false; };
  }, [data.fixtures, eventsError, predictions, scoreEvents, view]);

  const flash = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 3500);
  };

  const handleCodeSignIn = async () => {
    if (!loginName || !loginCode) {
      setLoginError("Choose your name and enter your friend code.");
      return;
    }
    setLoginSubmitting(true);
    setLoginError("");
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", name: loginName, code: loginCode }),
      });
      const body = await readApiResponse(response);
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Sign-in failed (${response.status}).`);
      if (typeof body.name !== "string" || !USERS.includes(body.name)) {
        throw new Error("The server returned an invalid sign-in response.");
      }
      setUser(body.name);
      setLoginCode("");
      setSessionWarning("");
      try {
        const result = await storage.get("ucl_preds");
        setPredictions(result.value ? JSON.parse(result.value) : {});
        setStorageWarning("");
      } catch (error) {
        setStorageWarning(error instanceof Error ? error.message : "Could not load shared predictions.");
      }
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Code sign-in failed.");
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!response.ok) throw new Error(`Sign-out failed (${response.status}).`);
      setUser(null);
      setPredictions({});
      setStorageWarning("");
      setSessionWarning("");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Sign-out failed.");
    }
  };

  const savePrediction = async () => {
    if (!user || !selected || !winner || homeScore === "" || awayScore === "") return;
    if (!Number.isInteger(Number(homeScore)) || !Number.isInteger(Number(awayScore)) || Number(homeScore) < 0 || Number(awayScore) < 0) {
      flash("Enter a valid score.");
      return;
    }
    if (
      scorerGoalsForTeam(selected.home) !== Number(homeScore) ||
      scorerGoalsForTeam(selected.away) !== Number(awayScore)
    ) {
      flash("Goalscorer picks must match each team's predicted score.");
      return;
    }
    if (actualResult({ ...selected, homeScore: Number(homeScore), awayScore: Number(awayScore) }) !== winner) {
      flash("Your selected result must match the predicted score.");
      return;
    }
    const key = predictionKey(selected.id, user);
    if (predictions[key]) {
      flash("This prediction is already locked.");
      return;
    }
    const next = {
      ...predictions,
      [key]: {
        winner,
        hs: Number(homeScore),
        as: Number(awayScore),
        scorers,
        season: selectedSeason,
        user,
        matchId: selected.id,
        home: selected.home,
        away: selected.away,
      },
    };
    try {
      await storage.set("ucl_preds", JSON.stringify(next));
      setPredictions(next);
      setStorageWarning("");
      setSelectedMatch(null);
      flash("Prediction saved and shared!");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown Firestore error.";
      flash(message.includes("Sign in")
        ? "Your session expired. Sign in with your friend code again."
        : `Prediction could not be saved: ${message}`);
    }
  };

  const addScorer = (name: string, team: string) => {
    if (!selected) return;
    const teamScore = team === selected.home
      ? Number(homeScore)
      : team === selected.away
        ? Number(awayScore)
        : 0;
    if (scorerGoalsForTeam(team) >= teamScore) {
      flash(`${teams.get(team)?.name || "This team"} has reached its predicted goal limit.`);
      return;
    }
    setScorers((current) => {
      const found = current.find((scorer) => scorer.name === name && scorer.team === team);
      return found
        ? current.map((scorer) => scorer === found ? { ...scorer, goals: scorer.goals + 1 } : scorer)
        : [...current, { name, team, goals: 1 }];
    });
  };

  const scorerGoalsForTeam = (teamId: string) => scorers
    .filter((scorer) => scorer.team === teamId)
    .reduce((sum, scorer) => sum + scorer.goals, 0);

  const leaderboard = useMemo(() => USERS.map((name) => {
    let points = 0;
    let played = 0;
    let slams = 0;
    let predicted = 0;
    for (const match of data.fixtures) {
      const prediction = predictions[predictionKey(match.id, name)];
      if (!prediction) continue;
      predicted += 1;
      const result = calculatePoints(prediction, match, scoreEvents[match.id]);
      if (result) {
        points += result.points;
        played += 1;
        if (result.slam) slams += 1;
      }
    }
    return { name, points, played, predicted, slams };
  }).sort((a, b) => b.points - a.points || b.slams - a.slams), [data.fixtures, predictions, scoreEvents]);
  const seasonOptions = useMemo(
    () => availablePredictionSeasons(predictions, activeSeason),
    [activeSeason, predictions],
  );
  const leaderboardScoreErrors = data.fixtures.filter((match) =>
    eventsError[match.id] && USERS.some((name) => predictions[predictionKey(match.id, name)]),
  ).length;
  const selectSeason = (season: number) => {
    if (season === selectedSeason) return;
    dataRequestVersion.current += 1;
    setSelectedSeason(season);
    setData({ ...EMPTY_DATA, season });
    setLoading(true);
    setRefreshing(false);
    setFootballError("");
    setSelectedMatch(null);
    setWinner("");
    setHomeScore("");
    setAwayScore("");
    setScorers([]);
    setSquadTeam(null);
    setMatchTab("upcoming");
  };

  const visibleMatches = data.fixtures
    .filter((match) => matchTab === "upcoming" ? match.status !== "finished" : match.status === "finished")
    .sort((a, b) => matchTab === "completed"
      ? b.date.localeCompare(a.date)
      : a.date.localeCompare(b.date));
  const groupedMatches = new Map<string, UclMatch[]>();
  for (const match of visibleMatches) {
    const date = new Date(match.date).toLocaleDateString();
    groupedMatches.set(date, [...(groupedMatches.get(date) || []), match]);
  }

  const beginPrediction = (match: UclMatch) => {
    setSelectedMatch(match.id);
    setWinner("");
    setHomeScore("");
    setAwayScore("");
    setScorers([]);
    setSquadTeam(Number(match.home));
    void loadSquad(Number(match.home));
  };
  const toggleMatch = (match: UclMatch) => {
    if (!user) return;
    if (selectedMatch === match.id) {
      setSelectedMatch(null);
      return;
    }
    if (match.status === "upcoming" && !predictions[predictionKey(match.id, user)]) {
      beginPrediction(match);
      return;
    }
    setSelectedMatch(match.id);
    setScorers([]);
    if (match.status === "upcoming") {
      setSquadTeam(Number(match.home));
      void loadSquad(Number(match.home));
    }
  };

  if (loading || authLoading) {
    return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#0a0e27", color: "white", fontFamily: "system-ui" }}>Loading UCL data…</main>;
  }

  if (!user) {
    return <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", padding: 20, background: "linear-gradient(180deg,#0a0e27,#141833,#0d1025)", color: "white", fontFamily: "system-ui" }}>
      <div style={{ textAlign: "center", marginBottom: 22 }}><div style={{ color: "#7986cb", letterSpacing: 3, fontSize: 10 }}>UEFA CHAMPIONS LEAGUE · {data.season}/{String(data.season + 1).slice(-2)}</div><h1 style={{ margin: "8px 0", fontSize: 32 }}>PREDICTOR</h1></div>
      {footballError && <p role="alert" style={{ ...panel, maxWidth: 420, color: "#ffb74d", fontSize: 12 }}>{footballError}</p>}
      {loginError && <p role="alert" style={{ ...panel, maxWidth: 420, color: "#ffb74d", fontSize: 12 }}>{loginError}</p>}
      <p style={{ color: "#9fa8da", fontSize: 12 }}>Enter your name and friend code.</p>
      <div style={{ width: "100%", maxWidth: 340, display: "grid", gap: 8 }}>
        <label style={{ display: "grid", gap: 5, color: "#9fa8da", fontSize: 11 }}>Name
          <select value={loginName} onChange={(event) => setLoginName(event.target.value)} style={{ ...button, width: "100%", fontSize: 14 }}>
            <option value="">Choose your name</option>
            {USERS.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 5, color: "#9fa8da", fontSize: 11 }}>Friend code
          <input type="password" autoComplete="current-password" value={loginCode} onChange={(event) => setLoginCode(event.target.value)} style={{ ...button, width: "100%", textAlign: "left" }} />
        </label>
        <button disabled={loginSubmitting} onClick={() => void handleCodeSignIn()} style={{ ...button, width: "100%", padding: 12, background: "#283593", fontWeight: 700 }}>
          {loginSubmitting ? "Checking code..." : "Continue"}
        </button>
      </div>
    </main>;
  }

  return <main style={{ minHeight: "100vh", background: "linear-gradient(180deg,#0a0e27,#131730,#0d1025)", color: "#fff", fontFamily: "'Segoe UI',system-ui" }}>
    <style>{`*{box-sizing:border-box}button:disabled{opacity:.45;cursor:not-allowed}input{color-scheme:dark}`}</style>
    {toast && <div role="status" style={{ position: "fixed", zIndex: 5, top: 12, left: "50%", transform: "translateX(-50%)", background: "#283593", padding: "10px 16px", borderRadius: 9, fontSize: 12 }}>{toast}</div>}
    <header style={{ position: "sticky", top: 0, zIndex: 2, padding: "12px 16px", background: "rgba(15,20,54,.96)", borderBottom: "1px solid rgba(255,255,255,.06)" }}>
      <div style={{ maxWidth: 720, margin: "auto", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <strong><span style={{ color: "#7986cb" }}>UCL</span> PREDICTOR</strong><span style={{ fontSize: 12, color: "#9fa8da" }}>{user} <button onClick={() => void handleSignOut()} style={{ ...button, padding: "4px 8px", marginLeft: 7 }}>Sign out</button></span>
      </div>
    </header>
    <section style={{ maxWidth: 720, margin: "auto", padding: "12px 14px" }}>
      {(footballError || storageWarning || sessionWarning) && <div role="alert" style={{ ...panel, marginBottom: 10, color: "#ffb74d", fontSize: 11 }}>{footballError && <div><strong>Live UCL data unavailable:</strong> {footballError}</div>}{storageWarning && <div><strong>Prediction storage:</strong> {storageWarning}</div>}{sessionWarning && <div><strong>Session:</strong> {sessionWarning}</div>}</div>}
      <div style={{ ...panel, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 }}>
        <label style={{ display: "grid", gap: 4, color: "#9fa8da", fontSize: 10 }}>SEASON
          <select value={selectedSeason} onChange={(event) => selectSeason(Number(event.target.value))} style={{ ...button, minWidth: 145, textAlign: "left", fontSize: 12 }}>
            {seasonOptions.map((season) => <option key={season} value={season}>{season}/{String(season + 1).slice(-2)}{season === activeSeason ? " · Current" : ""}</option>)}
          </select>
        </label>
        <span style={{ color: "#7986cb", fontSize: 10, textAlign: "right" }}>
          {selectedSeason === activeSeason ? "Current UCL season" : "Archive · this season only"}
        </span>
      </div>
      <nav style={{ display: "flex", gap: 4, marginBottom: 12 }}>
        {(["matches", "standings", "leaderboard"] as View[]).map((item) => <button key={item} onClick={() => {
          setView(item);
          if (item === "leaderboard") {
            void refreshSharedPredictions().catch((error: unknown) => {
              setStorageWarning(error instanceof Error ? error.message : "Could not refresh shared predictions.");
            });
          }
        }} style={{ ...button, flex: 1, color: view === item ? "#fff" : "#7986cb", borderColor: view === item ? "#3f51b5" : "rgba(255,255,255,.08)" }}>{item === "matches" ? "Matches" : item === "standings" ? "UCL table" : "Leaderboard"}</button>)}
      </nav>
      {view === "matches" && <>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
          {(["upcoming", "completed"] as MatchTab[]).map((item) => <button key={item} onClick={() => setMatchTab(item)} style={{ ...button, flex: 1, borderColor: matchTab === item ? "#3f51b5" : undefined }}>{item === "upcoming" ? `Upcoming / live (${data.fixtures.filter((match) => match.status !== "finished").length})` : `Finished (${data.fixtures.filter((match) => match.status === "finished").length})`}</button>)}
          <button onClick={() => void refreshFootball(true)} disabled={refreshing} style={button}>{refreshing ? "Refreshing…" : "↻"}</button>
        </div>
        <p style={{ color: "#7986cb", fontSize: 10, textAlign: "right" }}>UCL {data.season}/{String(data.season + 1).slice(-2)} · kickoff times in your local timezone · predictions close at kickoff{data.lastUpdated ? ` · updated ${new Date(data.lastUpdated).toLocaleTimeString()}` : ""}</p>
        {visibleMatches.length === 0 && <div style={{ ...panel, textAlign: "center", color: "#9fa8da", fontSize: 12 }}>{footballError ? "No cached fixtures are available. Retry after the live UCL provider responds." : `No ${matchTab} UCL fixtures found for this season.`}</div>}
        {[...groupedMatches.entries()].map(([date, matches]) => <section key={date} style={{ marginBottom: 16 }}>
          <h3 style={{ color: "#9fa8da", fontSize: 11, letterSpacing: 1 }}>{date}</h3>
          {matches.map((match) => {
            const home = teams.get(match.home);
            const away = teams.get(match.away);
            const squadGroups = groupSquadPlayers(squads[squadTeam || Number(match.home)] || []);
            const prediction = predictions[predictionKey(match.id, user)];
            const lockedPredictions = USERS.flatMap((name) => {
              const value = predictions[predictionKey(match.id, name)];
              return value ? [{ name, value }] : [];
            });
            const isOpen = selectedMatch === match.id;
            const points = prediction ? calculatePoints(prediction, match, scoreEvents[match.id]) : null;
            return <article key={match.id} style={{ ...panel, marginBottom: 6, padding: 12 }}>
              <button onClick={() => toggleMatch(match)} style={{ display: "block", width: "100%", padding: 0, textAlign: "left", border: 0, color: "inherit", background: "transparent", cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", color: "#7986cb", fontSize: 9, marginBottom: 9 }}><span>{match.stage}</span><span>{match.status === "live" ? "● LIVE" : match.status === "finished" ? match.wentToExtraTime ? "AET" : "FT" : localTime(match.date)}</span></div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}><TeamBadge team={home} /><span style={{ fontSize: 12, fontWeight: 700 }}>{home?.name || "Loading team"}</span></div>
                  <strong style={{ fontSize: 18 }}>{match.homeScore !== null && match.awayScore !== null ? `${match.homeScore} – ${match.awayScore}` : "vs"}</strong>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 7, minWidth: 0, textAlign: "right" }}><span style={{ fontSize: 12, fontWeight: 700 }}>{away?.name || "Loading team"}</span><TeamBadge team={away} /></div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 9, fontSize: 10, color: "#9fa8da" }}>
                  <span>{prediction ? `🔒 ${prediction.hs}–${prediction.as}${points ? ` · ${points.points} pts` : ""}` : match.status === "upcoming" ? "Tap to predict" : "No prediction"}</span>
                  <span>{USERS.filter((name) => predictions[predictionKey(match.id, name)]).length}/{USERS.length} predicted</span>
                </div>
              </button>
              {isOpen && <>
                <div style={{ marginTop: 12, borderTop: "1px solid rgba(255,255,255,.07)", paddingTop: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, fontSize: 11 }}>
                    <strong>Locked predictions</strong>
                    <span style={{ color: "#9fa8da" }}>{lockedPredictions.length}/{USERS.length}</span>
                  </div>
                  {lockedPredictions.length === 0
                    ? <div style={{ color: "#9fa8da", fontSize: 10 }}>No one has locked a prediction yet.</div>
                    : lockedPredictions.map(({ name, value }) => {
                      const predictedWinner = value.winner === "draw" ? "Draw" : teams.get(value.winner)?.name || "Unknown team";
                      const scorerPicks = value.scorers.length
                        ? value.scorers.map((scorer) => `${scorer.name} (${teams.get(scorer.team)?.code || "?"})${scorer.goals > 1 ? ` ×${scorer.goals}` : ""}`).join(", ")
                        : "No scorer picks";
                      return <div key={name} style={{ padding: "7px 0", borderTop: "1px solid rgba(255,255,255,.05)", fontSize: 10 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <strong>{name}{name === user ? " (you)" : ""}</strong>
                          <span>{predictedWinner} · {value.hs}–{value.as}</span>
                        </div>
                        <div style={{ marginTop: 3, color: "#9fa8da" }}>Scorer picks: {scorerPicks}</div>
                      </div>;
                    })}
                  <div style={{ marginTop: 6, color: "#7986cb", fontSize: 9 }}>Locked picks refresh while this match is open.</div>
                </div>
                {match.status === "finished" && <div style={{ marginTop: 8, color: "#9fa8da", fontSize: 10 }}>
                  {match.wentToExtraTime && scoreEvents[match.id]?.regulationScoreAvailable && <div>90-minute score: {match.homeScore! - scoreEvents[match.id].extraTimeGoals.home}–{match.awayScore! - scoreEvents[match.id].extraTimeGoals.away} · extra-time scorers count</div>}
                  {match.wentToExtraTime && scoreEvents[match.id] && !scoreEvents[match.id].regulationScoreAvailable && <div>90-minute score unavailable from ESPN; score points are withheld.</div>}
                  Actual goalscorers: {eventsError[match.id] || (scoreEvents[match.id] ? scoreEvents[match.id].scorers.map((goal) => `${goal.name}${goal.goals > 1 ? ` ×${goal.goals}` : ""}`).join(", ") || "No goals" : "Loading…")}
                </div>}
                {!prediction && match.status === "upcoming" && <div style={{ marginTop: 12, borderTop: "1px solid rgba(255,255,255,.07)", paddingTop: 10 }}>
                  <div style={{ display: "flex", gap: 5, marginBottom: 8 }}>
                    {[{ id: match.home, label: home?.name || "Home" }, { id: "draw", label: "Draw" }, { id: match.away, label: away?.name || "Away" }].map((option) => <button key={option.id} onClick={() => setWinner(option.id)} style={{ ...button, flex: 1, borderColor: winner === option.id ? "#7986cb" : undefined }}>{option.label}</button>)}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 8 }}>
                    <label style={{ display: "grid", gap: 4, color: "#9fa8da", fontSize: 10 }}>{home?.code}<input type="number" min="0" max="20" value={homeScore} onChange={(event) => { setHomeScore(event.target.value); if (event.target.value !== "" && awayScore !== "") setWinner(Number(event.target.value) > Number(awayScore) ? match.home : Number(event.target.value) < Number(awayScore) ? match.away : "draw"); }} style={input} /></label>
                    <span>–</span>
                    <label style={{ display: "grid", gap: 4, color: "#9fa8da", fontSize: 10 }}>{away?.code}<input type="number" min="0" max="20" value={awayScore} onChange={(event) => { setAwayScore(event.target.value); if (event.target.value !== "" && homeScore !== "") setWinner(Number(homeScore) > Number(event.target.value) ? match.home : Number(homeScore) < Number(event.target.value) ? match.away : "draw"); }} style={input} /></label>
                  </div>
                  <div style={{ display: "flex", gap: 5, margin: "8px 0" }}>{[match.home, match.away].map((id) => <button key={id} onClick={() => void loadSquad(Number(id))} style={{ ...button, flex: 1, borderColor: squadTeam === Number(id) ? "#7986cb" : undefined }}>{teams.get(id)?.name || "Club"} squad</button>)}</div>
                  <div style={{ marginBottom: 7, color: "#9fa8da", fontSize: 9 }}>
                    Scorer goals: {teams.get(match.home)?.code || "Home"} {scorerGoalsForTeam(match.home)}/{homeScore || 0} · {teams.get(match.away)?.code || "Away"} {scorerGoalsForTeam(match.away)}/{awayScore || 0}
                  </div>
                  {squadLoading && <div style={{ color: "#9fa8da", fontSize: 10 }}>Loading club squad…</div>}
                  <div style={{ maxHeight: 190, overflowY: "auto", display: "grid", gap: 7 }}>
                    {squadGroups.map(({ position, players }) => <div key={position}>
                      <div style={{ marginBottom: 4, color: "#7986cb", fontSize: 9, fontWeight: 700, textTransform: "uppercase" }}>{position === "Other" ? "Other players" : `${position}s`}</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {players.map((player) => {
                          const teamId = String(squadTeam || Number(match.home));
                          const selectedScorer = scorers.find((item) => item.name === player.name && item.team === teamId);
                          const teamScore = teamId === match.home ? Number(homeScore) : teamId === match.away ? Number(awayScore) : 0;
                          const atGoalLimit = scorerGoalsForTeam(teamId) >= teamScore;
                          return <button key={player.id} disabled={atGoalLimit} title={`${player.position}${player.jersey ? ` · #${player.jersey}` : ""}`} onClick={() => addScorer(player.name, teamId)} style={{ ...button, padding: "5px 7px", fontSize: 10 }}>
                            {player.jersey ? `#${player.jersey} ` : ""}{player.name} {selectedScorer ? `×${selectedScorer.goals} +` : "+"}
                          </button>;
                        })}
                      </div>
                    </div>)}
                  </div>
                  {!!scorers.length && <div style={{ display: "flex", flexWrap: "wrap", gap: 5, margin: "8px 0" }}>{scorers.map((scorer) => <span key={`${scorer.team}-${scorer.name}`} style={{ ...panel, padding: "4px 7px", fontSize: 10 }}>{scorer.name} ×{scorer.goals} <button onClick={() => setScorers((items) => items.flatMap((item) => item === scorer ? (item.goals > 1 ? [{ ...item, goals: item.goals - 1 }] : []) : [item]))} style={{ ...button, padding: "1px 5px" }}>−</button></span>)}</div>}
                  <button disabled={!winner || homeScore === "" || awayScore === "" || scorerGoalsForTeam(match.home) !== Number(homeScore) || scorerGoalsForTeam(match.away) !== Number(awayScore)} onClick={() => void savePrediction()} style={{ ...button, width: "100%", background: "#283593", fontWeight: 700 }}>🔒 Submit prediction</button>
                  <p style={{ color: "#7986cb", fontSize: 9, textAlign: "center" }}>Predictions lock when submitted. Deadline: kickoff at {localTime(match.date)} your local time.</p>
                </div>}
              </>}
            </article>;
          })}
        </section>)}
      </>}
      {view === "standings" && <section style={panel}>
        <h2 style={{ fontSize: 15, textAlign: "center" }}>UEFA CHAMPIONS LEAGUE TABLE · {data.season}/{String(data.season + 1).slice(-2)}</h2>
        {!data.standings.length ? <p style={{ color: "#9fa8da", textAlign: "center", fontSize: 12 }}>The provider has no table available for this season or stage.</p> : <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, whiteSpace: "nowrap" }}><thead><tr style={{ color: "#9fa8da", textAlign: "right" }}>{["#", "Club", "P", "W", "D", "L", "GF", "GA", "GD", "Pts"].map((header) => <th key={header} style={{ padding: 7, textAlign: header === "Club" ? "left" : "right" }}>{header}</th>)}</tr></thead>
            <tbody>{data.standings.map((row) => {
              const team = teams.get(row.team);
              const zoneColor = row.rank <= 8 ? "#4caf50" : row.rank <= 24 ? "#ffb74d" : "#f44336";
              return <tr key={row.team} title={row.description} style={{ borderTop: "1px solid rgba(255,255,255,.06)", textAlign: "right" }}>
                <td style={{ padding: 7, color: zoneColor, fontWeight: 700 }}>{row.rank}</td>
                <td style={{ padding: 7, textAlign: "left" }}><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><TeamBadge team={team} size={20} />{team?.name || row.team}{row.description && <small style={{ display: "block", color: "#7986cb" }}>{row.description}</small>}</span></td>
                {[row.played, row.wins, row.draws, row.losses, row.goalsFor, row.goalsAgainst, row.goalDifference, row.points].map((value, index) => <td key={index} style={{ padding: 7 }}>{value}</td>)}
              </tr>;
            })}</tbody></table>
          <p style={{ color: "#7986cb", fontSize: 9 }}>Qualification color hints: 1–8 round of 16 · 9–24 knockout playoffs · remaining teams eliminated.</p>
        </div>}
      </section>}
      {view === "leaderboard" && <section>
        <h2 style={{ fontSize: 15, textAlign: "center" }}>FRIENDS LEADERBOARD · {data.season}/{String(data.season + 1).slice(-2)}</h2>
        <div style={{ ...panel, marginBottom: 10, color: "#9fa8da", fontSize: 10 }}>Season totals are separate; switching seasons never combines points. Scorer points load automatically for completed matches and totals may update while they load. 1 pt correct 90-minute result · 2 pts exact 90-minute score · 1 pt per correct scorer · high-score predictions (a team over 3 and 5+ total) lose 1 pt per wrong scorer. Extra-time goals count as scorers; exact result + score + all scorer picks correct = double points.</div>
        {leaderboardScoreErrors > 0 && <div role="alert" style={{ ...panel, marginBottom: 5, color: "#ffb74d", fontSize: 10 }}>Actual goalscorers could not load for {leaderboardScoreErrors} match{leaderboardScoreErrors === 1 ? "" : "es"}; scorer points may be incomplete. Open the affected match to retry.</div>}
        {!leaderboard.some((row) => row.predicted > 0) && <div style={{ ...panel, marginBottom: 5, color: "#9fa8da", fontSize: 11, textAlign: "center" }}>No predictions have been recorded for this season.</div>}
        {leaderboard.map((row, index) => <div key={row.name} style={{ ...panel, display: "flex", alignItems: "center", gap: 9, padding: 10, marginBottom: 5 }}>
          <strong style={{ width: 25, color: index === 0 ? "#ffd700" : "#9fa8da" }}>{index + 1}</strong><span style={{ width: 28, height: 28, borderRadius: "50%", display: "grid", placeItems: "center", background: COLORS[USERS.indexOf(row.name)], fontWeight: 700 }}>{row.name[0]}</span>
          <div style={{ flex: 1 }}><strong>{row.name}</strong><div style={{ color: "#7986cb", fontSize: 9 }}>{row.predicted} predicted · {row.played} finished{row.slams ? ` · ${row.slams} grand slam${row.slams > 1 ? "s" : ""}` : ""}</div></div><strong style={{ fontSize: 18 }}>{row.points}</strong><small style={{ color: "#7986cb" }}>PTS</small>
        </div>)}
      </section>}
    </section>
  </main>;
}
