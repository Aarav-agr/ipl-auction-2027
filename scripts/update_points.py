#!/usr/bin/env python3
"""Download IPL ball-by-ball data from Cricsheet (free) and work out fantasy points.

Writes data/points.json, which the site reads to build the leaderboard.
Uses only the Python standard library, so it runs in GitHub Actions with no installs.

    python3 scripts/update_points.py                 # download from Cricsheet
    python3 scripts/update_points.py --zip file.zip  # use a zip you already have
    python3 scripts/update_points.py --dir folder    # use a folder of match .json files

Points follow Dream11's T20 table (checked on dream11.com, Dec 2026).
"""
import argparse, io, json, os, re, sys, urllib.request, zipfile
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CRICSHEET_URL = "https://cricsheet.org/downloads/ipl_json.zip"
SEASON = "2027"
HISTORY_SEASONS = ("2025", "2026")  # past seasons kept as "recent stats" for the auction
HISTORY_SEASON = "2026"

TEAM_CODES = {
    "Chennai Super Kings": "CSK", "Delhi Capitals": "DC", "Delhi Daredevils": "DC",
    "Gujarat Titans": "GT", "Kolkata Knight Riders": "KKR", "Lucknow Super Giants": "LSG",
    "Mumbai Indians": "MI", "Punjab Kings": "PBKS", "Kings XI Punjab": "PBKS",
    "Rajasthan Royals": "RR", "Royal Challengers Bengaluru": "RCB",
    "Royal Challengers Bangalore": "RCB", "Sunrisers Hyderabad": "SRH",
}

# ---- Points table (Dream11 T20) -------------------------------------------
P = {
    "playing": 4, "run": 1, "four": 4, "six": 6,
    "milestones": [(100, 16), (75, 12), (50, 8), (25, 4)],  # highest only
    "duck": -2,
    "wicket": 30, "lbw_bowled": 8,
    "wicket_hauls": [(5, 12), (4, 8), (3, 4)],  # highest only
    "maiden": 12, "dot": 1,
    "catch": 8, "three_catches": 4, "stumping": 12, "runout_direct": 12, "runout_shared": 6,
}
BOWLER_WICKETS = {"bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket"}
NOT_OUT_KINDS = {"retired hurt", "retired not out"}


def economy_points(balls, runs):
    if balls < 12:  # at least 2 overs
        return 0
    eco = runs * 6.0 / balls
    if eco < 5: return 6
    if eco < 6: return 4
    if eco <= 7: return 2
    if eco < 10: return 0
    if eco <= 11: return -2
    if eco <= 12: return -4
    return -6


def strike_rate_points(balls, runs):
    if balls < 10:
        return 0
    sr = runs * 100.0 / balls
    if sr > 170: return 6
    if sr > 150: return 4
    if sr > 130: return 2
    if sr >= 70: return 0
    if sr >= 60: return -2
    if sr >= 50: return -4
    return -6


def blank_line():
    return {"r": 0, "b": 0, "4s": 0, "6s": 0, "out": False, "batted": False,
            "balls_bowled": 0, "conceded": 0, "w": 0, "lbw_b": 0, "maidens": 0, "dots": 0,
            "ct": 0, "st": 0, "ro_direct": 0, "ro_shared": 0}


def score_line(s, role):
    """Fantasy points and a breakdown for one player's stats in one match."""
    bd = {"playing": P["playing"]}
    if s["batted"]:
        bd["runs"] = s["r"] * P["run"]
        bd["fours"] = s["4s"] * P["four"]
        bd["sixes"] = s["6s"] * P["six"]
        for limit, pts in P["milestones"]:
            if s["r"] >= limit:
                bd["milestone"] = pts
                break
        if s["out"] and s["r"] == 0 and role != "BOWL":
            bd["duck"] = P["duck"]
        if role != "BOWL":
            sr = strike_rate_points(s["b"], s["r"])
            if sr:
                bd["strike_rate"] = sr
    if s["balls_bowled"]:
        bd["wickets"] = s["w"] * P["wicket"]
        bd["lbw_bowled"] = s["lbw_b"] * P["lbw_bowled"]
        for limit, pts in P["wicket_hauls"]:
            if s["w"] >= limit:
                bd["haul"] = pts
                break
        bd["maidens"] = s["maidens"] * P["maiden"]
        bd["dots"] = s["dots"] * P["dot"]
        eco = economy_points(s["balls_bowled"], s["conceded"])
        if eco:
            bd["economy"] = eco
    fielding = s["ct"] * P["catch"] + (P["three_catches"] if s["ct"] >= 3 else 0)
    fielding += s["st"] * P["stumping"] + s["ro_direct"] * P["runout_direct"] + s["ro_shared"] * P["runout_shared"]
    if fielding:
        bd["fielding"] = fielding
    bd = {k: v for k, v in bd.items() if v}
    return sum(bd.values()), bd


def add_history(season_hist, pid, s, pts, date):
    """Add one match to a player's past-season line."""
    h = season_hist.setdefault(pid, {"m": 0, "pts": 0, "r": 0, "b": 0, "inn": 0, "out": 0, "hs": 0, "f50": 0,
                                     "w": 0, "bb": 0, "c": 0, "ct": 0, "best": [0, 0], "_log": []})
    h["m"] += 1
    h["pts"] += pts
    if s["batted"]:
        h["inn"] += 1; h["r"] += s["r"]; h["b"] += s["b"]; h["out"] += int(s["out"])
        h["hs"] = max(h["hs"], s["r"])
        if s["r"] >= 50:
            h["f50"] += 1
    if s["balls_bowled"]:
        h["w"] += s["w"]; h["bb"] += s["balls_bowled"]; h["c"] += s["conceded"]
        if (s["w"], -s["conceded"]) > (h["best"][0], -h["best"][1]) or h["best"] == [0, 0]:
            h["best"] = [s["w"], s["conceded"]]
    h["ct"] += s["ct"] + s["st"]
    h["_log"].append((date, pts))


def finish_history(season_hist):
    """Turn running totals into the compact form the site reads (last 5 newest first)."""
    out = {}
    for pid, h in season_hist.items():
        log = sorted(h.pop("_log"))
        h["last"] = [p for _, p in reversed(log[-5:])]
        # How often he had a big game (40+ points) and a quiet one (under 15): shows how steady he is.
        h["pcts"] = [sum(p >= 40 for _, p in log), sum(p < 15 for _, p in log)]
        if not h["bb"]:
            h.pop("best")
        out[pid] = {k: v for k, v in h.items() if v not in (0, [0, 0]) or k in ("m", "pts")}
    return dict(sorted(out.items()))


def match_stats(m):
    """Per-player stats from one Cricsheet match. Returns ({name: stats}, {name: team})."""
    info = m["info"]
    team_of = {}
    for team, names in info.get("players", {}).items():
        for n in names:
            team_of[n] = team
    stats = {}

    def line(name):
        return stats.setdefault(name, blank_line())

    for n in team_of:
        line(n)
    for inn in m.get("innings", []):
        if inn.get("super_over"):
            continue
        bat_team = inn.get("team")
        bowl_team = next((t for t in info.get("teams", []) if t != bat_team), None)
        for over in inn.get("overs", []):
            over_runs, over_legal, over_bowlers = 0, 0, set()
            for d in over.get("deliveries", []):
                for rep in (d.get("replacements", {}) or {}).get("match", []):
                    if rep.get("in"):
                        team_of.setdefault(rep["in"], rep.get("team"))
                        line(rep["in"])
                batter, bowler = d["batter"], d["bowler"]
                team_of.setdefault(batter, bat_team)
                team_of.setdefault(d.get("non_striker"), bat_team)
                team_of.setdefault(bowler, bowl_team)
                ex = d.get("extras", {}) or {}
                runs = d.get("runs", {})
                rb = runs.get("batter", 0)
                b = line(batter)
                b["batted"] = True
                line(d["non_striker"])["batted"] = True
                b["r"] += rb
                if "wides" not in ex:
                    b["b"] += 1
                if not runs.get("non_boundary"):
                    if rb == 4: b["4s"] += 1
                    elif rb == 6: b["6s"] += 1
                bw = line(bowler)
                charged = rb + ex.get("wides", 0) + ex.get("noballs", 0)
                bw["conceded"] += charged
                over_runs += charged
                over_bowlers.add(bowler)
                legal = "wides" not in ex and "noballs" not in ex
                if legal:
                    bw["balls_bowled"] += 1
                    over_legal += 1
                    if charged == 0:
                        bw["dots"] += 1
                for w in d.get("wickets", []):
                    kind = w.get("kind")
                    out = w.get("player_out")
                    if out and kind not in NOT_OUT_KINDS:
                        line(out)["out"] = True
                        line(out)["batted"] = True
                    if kind in BOWLER_WICKETS:
                        bw["w"] += 1
                        if kind in ("lbw", "bowled"):
                            bw["lbw_b"] += 1
                    fielders = [f.get("name") for f in w.get("fielders", []) or []
                                if f.get("name") and not f.get("substitute")]
                    if kind == "caught":
                        for f in fielders[:1]:
                            line(f)["ct"] += 1
                    elif kind == "caught and bowled":
                        bw["ct"] += 1
                    elif kind == "stumped":
                        for f in fielders[:1]:
                            line(f)["st"] += 1
                    elif kind == "run out":
                        if len(fielders) == 1:
                            line(fielders[0])["ro_direct"] += 1
                        else:
                            for f in fielders[:2]:
                                line(f)["ro_shared"] += 1
            if over_legal >= 6 and over_runs == 0 and len(over_bowlers) == 1:
                line(next(iter(over_bowlers)))["maidens"] += 1
    stats.pop(None, None)
    return stats, team_of


# ---- Name matching ----------------------------------------------------------
def tokens(name):
    return [t for t in re.split(r"[^a-z]+", name.lower()) if t]


def match_player(cs_name, candidates):
    """Pick the pool player that a Cricsheet name (like 'V Kohli') refers to, or None."""
    ct = tokens(cs_name)
    if not ct:
        return None
    last, first = ct[-1], cs_name.split()[0]
    initials = first if first.isupper() and len(first) <= 4 else None
    scored = []
    for p in candidates:
        pt = tokens(p["name"])
        if last not in pt:
            continue
        if " ".join(ct) == " ".join(pt):
            return p
        score = 1 + sum(1 for t in ct[:-1] if t in pt)
        if initials and pt[0][0] == initials[0].lower():
            score += 1
        elif not initials and ct[0] == pt[0]:
            score += 2
        scored.append((score, p))
    if not scored:
        return None
    scored.sort(key=lambda x: -x[0])
    if len(scored) == 1 or scored[0][0] > scored[1][0]:
        return scored[0][1]
    return None


# ---- Main -------------------------------------------------------------------
def load_matches(args):
    if args.dir:
        for fn in sorted(os.listdir(args.dir)):
            if fn.endswith(".json"):
                with open(os.path.join(args.dir, fn), encoding="utf-8") as f:
                    yield fn[:-5], json.load(f)
        return
    if args.zip:
        data = open(args.zip, "rb").read()
    else:
        req = urllib.request.Request(CRICSHEET_URL, headers={"User-Agent": "ipl-friends-league"})
        data = urllib.request.urlopen(req, timeout=120).read()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for fn in z.namelist():
            if fn.endswith(".json"):
                yield os.path.basename(fn)[:-5], json.loads(z.read(fn))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip"); ap.add_argument("--dir")
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "points.json"))
    ap.add_argument("--players", default=os.path.join(ROOT, "data", "players.json"))
    args = ap.parse_args()

    pool = json.load(open(args.players, encoding="utf-8"))["players"]
    by_team = {}
    for p in pool:
        by_team.setdefault(p["team"], []).append(p)
    overrides_path = os.path.join(ROOT, "data", "name_overrides.json")
    overrides = json.load(open(overrides_path)) if os.path.exists(overrides_path) else {}
    pool_by_id = {p["id"]: p for p in pool}
    # Cricsheet's own person ids. A shared surname is never enough: Karn Sharma is not Kartik Sharma.
    ids_path = os.path.join(ROOT, "scripts", "person_ids.json")
    person_ids = json.load(open(ids_path, encoding="utf-8")) if os.path.exists(ids_path) else {}
    by_person = {v[0]: k for k, v in person_ids.items() if v}

    matches, unmatched, history = [], {}, {}
    for hs in HISTORY_SEASONS:
        history[hs] = {}
    for mid, m in load_matches(args):
        info = m.get("info", {})
        if "Indian Premier League" not in (info.get("event", {}) or {}).get("name", ""):
            continue
        season = str(info.get("season", ""))
        if season != SEASON and season not in HISTORY_SEASONS:
            continue
        if not any(inn.get("overs") for inn in m.get("innings", [])):
            continue  # abandoned without a ball bowled
        stats, team_of = match_stats(m)
        players_out = {}
        for name, s in stats.items():
            code = TEAM_CODES.get(team_of.get(name) or "")
            key = f"{name}|{code}"
            p = pool_by_id.get(overrides.get(key) or overrides.get(name) or "")
            who = (info.get("registry", {}).get("people") or {}).get(name)
            if not p:
                p = pool_by_id.get(by_person.get(who, ""))
            if not p and season == SEASON:
                # Not in the id list: match by name, inside his own team only. If Cricsheet gives an
                # id we don't know, it can only be a player whose id we don't have yet.
                p = match_player(name, [x for x in by_team.get(code, []) if not who or not person_ids.get(x["id"])])
            elif not p and not who:
                p = match_player(name, pool)  # a scorecard with no ids at all (never seen from Cricsheet)
            role = p["role"] if p else "BAT"
            pts, bd = score_line(s, role)
            if season != SEASON:
                if p:
                    add_history(history.setdefault(season, {}), p["id"], s, pts, (info.get("dates") or [""])[0])
                continue
            if not p:
                unmatched[key] = unmatched.get(key, 0) + 1
                continue
            players_out[p["id"]] = {
                "pts": pts, "bd": bd,
                "bat": [s["r"], s["b"], s["4s"], s["6s"], int(s["out"])] if s["batted"] else None,
                "bowl": [s["balls_bowled"], s["conceded"], s["w"], s["maidens"], s["dots"]] if s["balls_bowled"] else None,
                "field": [s["ct"], s["st"], s["ro_direct"] + s["ro_shared"]],
            }
        if season != SEASON:
            continue
        ev = info.get("event", {}) or {}
        teams = [TEAM_CODES.get(t, t) for t in info.get("teams", [])]
        outcome = info.get("outcome", {})
        winner = TEAM_CODES.get(outcome.get("winner", ""), outcome.get("winner"))
        matches.append({
            "id": mid, "date": (info.get("dates") or [""])[0],
            "no": ev.get("match_number") or ev.get("stage") or "",
            "teams": teams, "winner": winner or outcome.get("result", ""),
            "players": players_out,
        })
    matches.sort(key=lambda x: (x["date"], str(x["id"])))
    out = {
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "Cricsheet (cricsheet.org), Dream11 T20 points",
        "season": SEASON, "matches": matches,
        "history": {hs: finish_history(h) for hs, h in history.items()},
        "unmatched": dict(sorted(unmatched.items())),
    }
    # Keep the old timestamp when nothing changed, so the scheduled job only commits real news.
    try:
        old = json.load(open(args.out, encoding="utf-8"))
        if {k: v for k, v in old.items() if k != "updatedAt"} == {k: v for k, v in out.items() if k != "updatedAt"}:
            out["updatedAt"] = old.get("updatedAt")
    except (OSError, ValueError):
        pass
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, args.out)
    print(f"{len(matches)} IPL {SEASON} matches, " + ", ".join(f"{len(h)} players with {hs} stats" for hs, h in history.items()) + ", "
          f"{len(unmatched)} unmatched names")


if __name__ == "__main__":
    sys.exit(main())
