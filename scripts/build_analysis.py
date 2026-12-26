#!/usr/bin/env python3
"""Player highlights for the auction, worked out from every ball Cricsheet has for them.

Reads Cricsheet's full archive, splits every T20 innings into powerplay, middle and death overs,
adds the numbers up by tournament and season, ranks everyone who played in that tournament, and
keeps only the few lines per player that stand out. Writes data/analysis.json.

    python3 scripts/build_analysis.py --zip all_json.zip [--cards folder] [--study folder]

--cards adds T20 tournaments that Cricsheet does not have, from scorecards fetched by fetch_scorecards.py.
Those have no ball-by-ball, so they count for whole innings only, never for a phase or for dot balls. Only T20s count.

Phases: the powerplay is what the scorecard says it was; death is the last quarter of the innings
(overs 16 to 20 of 20); middle is the rest. A shortened innings is scaled the same way. Super overs
are left out. Wides and no-balls count against the bowler; byes and leg byes do not. Run-outs are
not the bowler's. Players are matched by Cricsheet person id (scripts/person_ids.json), never by surname.
"""
import argparse, collections, json, os, re, statistics, sys, unicodedata, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FULL = {"India", "Australia", "England", "New Zealand", "South Africa", "Pakistan", "Sri Lanka",
        "Bangladesh", "West Indies", "Afghanistan", "Zimbabwe", "Ireland"}
# Cricsheet event name -> (short name, how much it tells you about IPL cricket)
COMPS = {
    "Indian Premier League": ("IPL", 1.0), "Syed Mushtaq Ali Trophy": ("SMAT", .85),
    "SA20": ("SA20", .8), "Big Bash League": ("BBL", .8), "International League T20": ("ILT20", .75),
    "Pakistan Super League": ("PSL", .8), "Caribbean Premier League": ("CPL", .75),
    "The Hundred Men's Competition": ("The Hundred", .75), "Major League Cricket": ("MLC", .75),
    "Vitality Blast": ("T20 Blast", .65), "Vitality Blast Men": ("T20 Blast", .65),
    "NatWest T20 Blast": ("T20 Blast", .65), "Bangladesh Premier League": ("BPL", .6),
    "Lanka Premier League": ("LPL", .6), "Super Smash": ("Super Smash", .55),
    "CSA T20 Challenge": ("CSA T20 Challenge", .55), "European T20 Premier League": ("European T20 Premier League", .5),
    "Nepal Premier League": ("Nepal Premier League", .45),
}
WC = {"ICC Men's T20 World Cup": ("T20 World Cup", .95), "Men's T20 Asia Cup": ("T20 Asia Cup", .6)}
SINCE = "2025-01-01"          # "recent" for the phase table and T20Is
OLDEST = "2024-06-01"         # tournaments that ended before this are not ranked
BOWLER = {"bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket"}
# Minimums, so that one good (or bad) match never earns a line. A tournament can ask for more.
MIN_BALLS = 60                # 10 overs bowled, or 60 balls faced, behind every rate and rank
MIN_BAT_ALL = 100             # balls faced for a rank over the whole innings
MIN_INNINGS = 5               # and spread over at least this many innings
MIN_HABIT = 10                # innings behind "how often" lines
NOT_OUT = {"retired hurt", "retired not out"}
PH = ("pp", "mid", "death")
HEAD = {("bat", "pp"): "Powerplay batting", ("bat", "mid"): "Middle-overs batting", ("bat", "death"): "Death-overs batting",
        ("bowl", "pp"): "Powerplay bowling", ("bowl", "mid"): "Middle-overs bowling", ("bowl", "death"): "Death bowling",
        ("bat", "all"): "Batting", ("bowl", "all"): "Bowling"}
# bat: runs, balls, fours, sixes, outs, dots   bowl: balls, conceded, wickets, dots
ZERO = {"bat": (0,) * 6, "bowl": (0,) * 4}


def innings_shape(inn, default):
    """(powerplay full overs, extra deliveries of the next over, first death over) for one T20 innings."""
    a, b, bpo = default, 0, None
    pps = [p for p in inn.get("powerplays", []) if p.get("type") == "mandatory" and float(p["from"]) < 1]
    if pps:
        o, _, d = str(pps[0]["to"]).partition(".")
        a, b = int(o), int(d or 0)
        if b >= inn["_bpo"]:
            a, b = a + 1, 0
    size = round(20 * (a + b / inn["_bpo"]) / default)
    t = (inn.get("target") or {}).get("overs")
    if t:
        size = int(float(t))
    size = max(1, min(20, size))
    return a, b, size - max(1, round(size / 4))


def balls(m):
    """Every ball of a T20 (super overs left out): innings no, batting team, phase, delivery."""
    i = m["info"]
    bpo = i.get("balls_per_over", 6)
    ev = (i.get("event") or {}).get("name", "")
    default = 5 if bpo == 5 else 4 if ev == "Big Bash League" and i["dates"][0] >= "2020-07" else 6
    for n, inn in enumerate(m.get("innings", [])):
        if inn.get("super_over"):
            continue
        inn["_bpo"] = bpo
        a, b, death = innings_shape(inn, default)
        for o in inn.get("overs", []):
            k = o["over"]
            for pos, d in enumerate(o["deliveries"], 1):
                yield n, inn["team"], ("pp" if k < a or (k == a and pos <= b) else "death" if k >= death else "mid"), d


def add(t, key, vals):
    old = t.get(key)
    t[key] = tuple(x + y for x, y in zip(old, vals)) if old else tuple(vals)


def match_table(m):
    """{(person id, 'bat'|'bowl', phase): numbers} for one match, plus where each batter came in."""
    ids = m["info"]["registry"]["people"]
    t, entry = {}, {}
    for n, _, ph, d in balls(m):
        ex, rb = d.get("extras") or {}, d["runs"]["batter"]
        faced = "wides" not in ex
        bat, bowl = ids[d["batter"]], ids[d["bowler"]]
        entry.setdefault(bat, ph); entry.setdefault(ids[d["non_striker"]], ph)
        nb = d["runs"].get("non_boundary")
        add(t, (bat, "bat", ph), (rb, int(faced), int(rb == 4 and not nb), int(rb == 6 and not nb), 0, int(faced and rb == 0)))
        cost = rb + ex.get("wides", 0) + ex.get("noballs", 0)
        legal = faced and "noballs" not in ex
        w = 0
        for x in d.get("wickets", []):
            if x["kind"] in BOWLER:
                w += 1
            if x["kind"] not in NOT_OUT:
                add(t, (ids[x["player_out"]], "bat", ph), (0, 0, 0, 0, 1, 0))
        add(t, (bowl, "bowl", ph), (int(legal), cost, w, int(legal and cost == 0)))
    return t, entry


def comps_of(i):
    """The ranking tables a match belongs to: [(name, season label, weight)]."""
    ev = (i.get("event") or {}).get("name", "")
    if i.get("team_type") == "club":
        c = COMPS.get(ev)
        out = [(c[0], str(i.get("season")), c[1])] if c else []
        if c and c[0] == "IPL" and str(i.get("season")) in ("2025", "2026"):
            out.append(("IPL", "2025 and 2026 together", .95))   # enough overs for phases a single season can't settle
        return out
    out = []
    if ev in WC:
        out.append((WC[ev][0], i["dates"][0][:4], WC[ev][1]))
    if i["dates"][0] >= SINCE and all(t in FULL for t in i["teams"]):
        out.append(("T20Is", "since Jan 2025", .9))
    return out


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def comp_label(c, s):
    return f"{c} {s}".replace(" together", "")


def total(tab, disc):
    out = ZERO[disc]
    for ph in PH + ("na",):          # "na": from a scorecard, phase not known
        out = tuple(x + y for x, y in zip(out, tab.get((disc, ph), ZERO[disc])))
    return out


def rates(disc, v):
    if disc == "bat":
        return {"sr": 100 * v[0] / v[1] if v[1] else None}
    return {"econ": 6 * v[1] / v[0] if v[0] else None, "dot": 100 * v[3] / v[0] if v[0] else None}


def plain_name(s):
    return " ".join(re.sub(r"[^a-z ]", " ", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()).split())


def card_table(m):
    """match_table() for a scorecard: {(source id, disc, 'na'): numbers}, everyone listed, {id: (name, team)}."""
    t, listed, who = {}, set(), {}
    for s in m.get("statistics") or []:
        team = s["team"]
        for x in team.get("inningBatsmen") or []:
            q = x.get("player") or {}
            if not q.get("id"): continue
            h = "hl" + str(q["id"]); listed.add(h); who[h] = (q["name"], team["name"])
            how = plain_name(x.get("dismissalStatus") or "")
            if not x.get("balls") and how in ("", "did not bat", "dnb", "absent", "absent hurt"): continue
            out = how not in ("", "not out", "retired hurt", "retired not out", "did not bat")
            add(t, (h, "bat", "na"), (x.get("runs") or 0, x.get("balls") or 0, x.get("fours") or 0, x.get("sixes") or 0, int(out), 0))
        for x in team.get("inningBowlers") or []:
            q = x.get("player") or {}
            if not q.get("id"): continue
            h = "hl" + str(q["id"]); listed.add(h); who.setdefault(h, (q["name"], None))
            o, _, b = str(x.get("overs") or 0).partition(".")
            n = 6 * int(o) + int(b[:1] or 0)
            if n or x.get("concededRuns"): add(t, (h, "bowl", "na"), (n, x.get("concededRuns") or 0, x.get("wickets") or 0, 0))
    return t, listed, who


def read_cards(folder, full):
    """[(comp, season, weight, date, teams, table, listed, who)] for every season that is downloaded whole.

    full: seasons Cricsheet already covers ball by ball, which are left alone."""
    os.environ["HL_DIR"] = folder
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
    import fetch_scorecards as fs
    fs.DIR, fs.MAX = folder, 0               # only what is on disk
    out = []
    for (league, season), (c, label, w) in fs.SEASONS:
        if (c, label) in full: continue
        try:
            l = fs.matches(league, season)
        except fs.Stop:
            continue
        if not l or not (all(map(fs.have, l)) or os.environ.get("CARDS_PARTIAL")): continue
        for m, card in fs.season_cards(league, season):
            out.append((c, label, w, m["startDate"][:10], [m["homeTeam"]["name"], m["awayTeam"]["name"]], *card_table(card)))
    return out


def match_people(cards, pool, known, state):
    """{source id: player id}. known is the checked list; anyone else needs the same full name, only one person of
    that name in the source, and the same SMAT team as in Cricsheet. Never a surname alone."""
    got = {"hl" + v: k for k, v in known.items() if v}
    byname, teams = collections.defaultdict(set), collections.defaultdict(set)
    for c, *_, who in cards:
        for h, (n, t) in who.items():
            byname[plain_name(n)].add(h)
            if c == "SMAT" and t: teams[h].add(plain_name(t))
    unsure = []
    for p in pool:
        if p["id"] in known or p["id"] in got.values(): continue
        hs = byname.get(plain_name(p["name"]), set())
        if len(hs) == 1 and teams[min(hs)] & state.get(p["id"], set()): got[min(hs)] = p["id"]
        elif hs: unsure.append((p["name"], p["team"], sorted((h, sorted(teams[h])) for h in hs), sorted(state.get(p["id"], []))))
    return got, unsure


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", required=True); ap.add_argument("--study"); ap.add_argument("--cards")
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "analysis.json"))
    a = ap.parse_args()
    pool = json.load(open(os.path.join(ROOT, "data/players.json"), encoding="utf-8"))["players"]
    ids = json.load(open(os.path.join(ROOT, "scripts/person_ids.json"), encoding="utf-8"))
    pid_of = {v[0]: k for k, v in ids.items() if v}

    T = {}                                   # (comp, season) -> {person: {(disc, phase): numbers}}
    inns = collections.Counter()             # (comp, person, disc, phase) -> innings
    meta = {}                                # (comp, season) -> weight, matches, last date, team games
    games = collections.defaultdict(list)    # pool player -> [(date, comps, {(disc, phase): numbers}, entry)]
    apps = collections.defaultdict(collections.Counter)  # pool player -> format counts
    mtot = collections.defaultdict(lambda: collections.defaultdict(int))
    used, used_n = collections.Counter(), 0
    state = collections.defaultdict(set)     # pool player -> his SMAT teams
    upto = ""
    z = zipfile.ZipFile(a.zip)
    for fn in z.namelist():
        if not fn.endswith(".json"):
            continue
        m = json.loads(z.read(fn)); i = m["info"]
        if i.get("gender") != "male":
            continue
        reg = i["registry"]["people"]
        mine = {pid_of[reg[p]] for ps in i["players"].values() for p in ps if reg.get(p) in pid_of}
        mt = i["match_type"]
        kind = "T20" if mt in ("T20", "IT20") else "50-over" if mt in ("ODI", "ODM") else "first-class"
        ev = (i.get("event") or {}).get("name", "?")
        for p in mine:
            apps[p][kind] += 1
        if mine:
            used_n += 1
            used[(kind, COMPS.get(ev, (ev,))[0] if i.get("team_type") == "club" else "internationals")] += 1
        date = i["dates"][-1]
        cs = comps_of(i) if kind == "T20" else []
        if kind != "T20" or not (mine or cs) or not any(x.get("overs") for x in m.get("innings", [])):
            continue
        upto = max(upto, date)
        if cs and cs[0][0] == "SMAT":
            for tm, ps in i["players"].items():
                for p in ps:
                    if reg.get(p) in pid_of: state[pid_of[reg[p]]].add(plain_name(tm))
        t, entry = match_table(m)
        for c, s, w in cs:
            k = (c, s)
            q = meta.setdefault(k, {"w": w, "n": 0, "last": "", "teams": collections.Counter()})
            q["n"] += 1; q["last"] = max(q["last"], date); q["teams"].update(i["teams"])
            tab = T.setdefault(k, {})
            for (p, disc, ph), v in t.items():
                add(tab.setdefault(p, {}), (disc, ph), v)
                inns[(k, p, disc, ph)] += 1
            for p, disc in {(p, disc) for p, disc, _ in t}:
                inns[(k, p, disc, "all")] += 1
            for ps in i["players"].values():
                for p in ps:
                    mtot[k][reg[p]] += 1
        for p in mine:
            me = ids[p][0]
            games[p].append((date, [(c, s) for c, s, _ in cs], {(d, ph): v for (q, d, ph), v in t.items() if q == me}, entry.get(me)))

    # ---- tournaments known only from scorecards ----
    hid = {}
    if a.cards:
        cards = read_cards(a.cards, {k for k, q in meta.items() if q["n"] >= 60})
        known = json.load(open(os.path.join(ROOT, "scripts/highlightly_ids.json"), encoding="utf-8"))
        who, unsure = match_people(cards, pool, known, state)
        hid = {v: k for k, v in who.items()}
        for k in {(c[0], c[1]) for c in cards}:          # a handful of these matches may be in Cricsheet: use one source
            for store in (T, meta, mtot): store.pop(k, None)
            for x in [x for x in inns if x[0] == k]: del inns[x]
            for pid in games: games[pid] = [x for x in games[pid] if k not in x[1]]
        for c, s, w, date, teams, t, listed, names_ in cards:
            k = (c, s); upto = max(upto, date)
            me_of = {h: ((ids.get(who[h]) or [None])[0] or h) if h in who else h for h in listed}
            q = meta.setdefault(k, {"w": w, "n": 0, "last": "", "teams": collections.Counter(), "cards": True})
            q["n"] += 1; q["last"] = max(q["last"], date); q["teams"].update(teams)
            tab = T.setdefault(k, {})
            for (h, disc, ph), v in t.items():
                add(tab.setdefault(me_of[h], {}), (disc, ph), v); inns[(k, me_of[h], disc, "all")] += 1
            for h in listed:
                mtot[k][me_of[h]] += 1
                if h in who: games[who[h]].append((date, [k], {(d, ph): v for (x, d, ph), v in t.items() if x == h}, None))
        print("from scorecards:", {" ".join(k): q["n"] for k, q in meta.items() if q.get("cards")}, "| players matched:", len(hid))
        print("without a usable id:", sorted({n[0] for c in cards for h, n in c[-1].items() if h.startswith("hlname:")}))
        for x in unsure: print("  not sure, left out:", *x)

    # ---- which tournaments are ranked: recent, and finished (or nearly) ----
    ranked = {}
    seasons = collections.defaultdict(list)
    for (c, s), q in meta.items():
        if "together" in s:
            ranked[(c, s)] = q
        else:
            seasons[c].append((q["last"], s, q["n"]))
    for c, l in seasons.items():
        l.sort()
        for j, (last, s, n) in enumerate(l):
            if "together" not in s and (last < OLDEST or (j and n < .6 * l[j - 1][2] and j == len(l) - 1 and c != "SMAT")):
                continue
            if c == "SMAT" and n < 60:       # Cricsheet has only a few matches of some seasons
                continue
            ranked[(c, s)] = meta[(c, s)]

    # ---- rank everyone in every tournament ----
    R = collections.defaultdict(list)        # person -> candidate facts
    pct = collections.defaultdict(list)      # (person, disc, phase) -> [(percentile, weight)]
    refs = {}
    for k, q in ranked.items():
        L = statistics.median(q["teams"].values()) if k[0] != "T20Is" else 24
        rec = 1.0 if q["last"] >= "2026-01-01" else .75 if q["last"] >= "2025-01-01" else .35
        for disc in ("bat", "bowl"):
            for ph in PH + ("all",):
                rows = {p: (total(t, disc) if ph == "all" else t.get((disc, ph))) for p, t in T[k].items()}
                rows = {p: v for p, v in rows.items() if v}
                nb = 1 if disc == "bat" else 0
                if disc == "bowl":
                    need = 6 * max(12, round(1.4 * L)) if ph == "all" else max(MIN_BALLS, 6 * round(.7 * L))
                else:
                    need = round(max(MIN_BAT_ALL, 10 * L)) if ph == "all" else round(max(MIN_BALLS, 5 * L))
                qual = {p: v for p, v in rows.items() if v[nb] >= need and inns[(k, p, disc, ph)] >= MIN_INNINGS}
                if len(qual) >= 12:
                    for met, sign in ([("sr", -1)] if disc == "bat" else [("econ", 1)] if q.get("cards") else [("econ", 1), ("dot", -1)]):
                        val = {p: rates(disc, v)[met] for p, v in qual.items()}
                        order = sorted(val.values(), key=lambda x: sign * x)
                        for p, x in val.items():
                            rank = order.index(x) + 1
                            R[p].append(dict(k=k, disc=disc, ph=ph, met=met, val=x, rank=rank, n=len(val), need=need, w=q["w"] * rec, v=qual[p], m=mtot[k][p]))
                            if met in ("sr", "econ"):
                                pct[(p, disc, ph)].append((1 - (rank - .5) / len(val), qual[p][nb] * q["w"] * rec))
                met, col = ("runs", 0) if disc == "bat" else ("wkts", 2)
                order = sorted((v[col] for v in rows.values()), reverse=True)
                for p, v in rows.items():
                    rank = order.index(v[col]) + 1
                    if p not in qual:
                        continue
                    sr_place = next((x["rank"] / x["n"] for x in R[p] if x["k"] == k and x["disc"] == disc and x["ph"] == ph and x["met"] == "sr"), 0)
                    if sr_place > .6:            # plenty of runs, but too slowly to call it a strength
                        continue
                    if rank <= (10 if k[0] in ("IPL", "SMAT") else 6) and v[col] >= (100 if disc == "bat" else 6):
                        R[p].append(dict(k=k, disc=disc, ph=ph, met=met, val=v[col], rank=rank, tie=order.count(v[col]) > 1, n=len(rows), need=need, w=q["w"] * rec, v=v, m=mtot[k][p]))

    def steady(p, disc, ph):
        l = pct.get((p, disc, ph), [])
        return sum(x * w for x, w in l) / sum(w for _, w in l) if l else None

    # ---- habits: how often it happens, match by match ----
    habits = collections.defaultdict(list)
    hab_rows = collections.defaultdict(dict)
    out, cand_dump = {}, {}
    for p in pool:
        pid, role = p["id"], p["role"]
        g = sorted(games.get(pid, []), key=lambda x: x[0])
        for k in ranked:
            if ranked[k]["last"] < "2025-06-01":
                continue
            mg = [x for x in g if k in x[1]]
            bat = [(total(x[2], "bat"), x[3]) for x in mg]
            bat = [(v, e) for v, e in bat if v[1] or v[4]]
            if len(bat) >= MIN_HABIT and sum(e == "pp" for _, e in bat) >= .7 * len(bat):
                hab_rows[(k, "early")][pid] = (sum(v[4] > 0 and v[1] <= 10 for v, _ in bat), len(bat))
            bowl = [total(x[2], "bowl") for x in mg]
            bowl = [v for v in bowl if v[0] >= 6]
            if len(bowl) >= MIN_HABIT and sum(v[0] for v in bowl) >= 15 * len(bowl):
                hab_rows[(k, "wkt")][pid] = (sum(v[2] > 0 for v in bowl), len(bowl))
    for (k, what), rows in hab_rows.items():
        if len(rows) < 12:
            continue
        order = sorted((x / n for x, n in rows.values()), reverse=True)
        for pid, (x, n) in rows.items():
            pos = (order.index(x / n) + .5) / len(order)      # 0 = most often
            habits[pid].append(dict(k=k, what=what, x=x, n=n, pos=pos, w=ranked[k]["w"] * (1 if ranked[k]["last"] >= "2026" else .75)))

    def line(f):
        c = comp_label(*f["k"])
        r = ordinal(f["rank"])
        least = f"(min {f['need'] // 6} overs)" if f["disc"] == "bowl" else f"(min {f['need']} balls)"
        if f["met"] == "sr": return f"{r} of {f['n']} for strike rate in {c}, {f['val']:.0f} {least}"
        if f["met"] == "econ": return f"{r} of {f['n']} for economy in {c}, {f['val']:.1f} an over {least}"
        if f["met"] == "dot": return f"{r} of {f['n']} for dot balls in {c}, {f['val']:.0f}% {least}"
        most = "most" if f["rank"] == 1 else f"{r} most"
        if f.get("tie"): most = f"joint {most}"
        if f["met"] == "runs":
            return f"{most} runs in {c}, {f['val']} at strike rate {100 * f['v'][0] / max(1, f['v'][1]):.0f}"
        return f"{most} wickets in {c}, {f['val']} in {f['m']} matches"

    for p in pool:
        pid, role = p["id"], p["role"]
        me = ids[pid][0] if ids.get(pid) else hid.get(pid)
        g = sorted(games.get(pid, []), key=lambda x: x[0])
        recent = [x for x in g if x[0] >= SINCE]
        tab = {}
        for x in recent:
            for key, v in x[2].items():
                add(tab, key, v)
        rb, ro = total(tab, "bat"), total(tab, "bowl")
        good, bad = [], []
        for f in R.get(me, []):
            d, ph = f["disc"], f["ph"]
            rel = 1.0
            if role == "BOWL" and d == "bat": rel = .45
            if role in ("BAT", "WK") and d == "bowl": rel = .7 if ro[0] >= 240 else 0
            if not rel: continue
            st = steady(me, d, ph)
            if f["met"] in ("runs", "wkts"):
                ext = 1 - (f["rank"] - 1) / 20
                if st is None or st < .4: ext -= .25
                if ext > .5: good.append((ext * f["w"] * rel * (1 if ph != "all" else .97) + .1 * (f["rank"] <= 3), f))
                continue
            top = (f["rank"] - .5) / f["n"]
            if top <= .2 and (st or 0) >= .55:
                good.append(((1 - 1.2 * top) * f["w"] * rel * (.8 if f["met"] == "dot" else 1) + .1 * (f["rank"] <= 3), f))
            if top >= .75 and st is not None and st <= .42 and f["met"] != "dot" and rel == 1:
                bad.append(((1 - 1.2 * (1 - top)) * f["w"], f))
        for h in habits.get(pid, []):
            c = comp_label(*h["k"])
            if h["what"] == "early" and role != "BOWL":
                if h["pos"] <= .15: bad.append((.9 * h["w"], dict(disc="bat", ph="habit", k=h["k"], head="Gets out early", text=f"out within 10 balls in {h['x']} of {h['n']} innings in {c}")))
                if h["pos"] >= .88: good.append((.8 * h["w"], dict(disc="bat", ph="habit", k=h["k"], head="Hard to remove early", text=f"out within 10 balls in only {h['x']} of {h['n']} innings in {c}")))
            if h["what"] == "wkt" and role in ("BOWL", "AR"):
                if h["pos"] <= .12: good.append((.85 * h["w"], dict(disc="bowl", ph="habit", k=h["k"], head="Regular wickets", text=f"at least one in {h['x']} of {h['n']} innings bowled in {c}")))
                if h["pos"] >= .85: bad.append((.85 * h["w"], dict(disc="bowl", ph="habit", k=h["k"], head="Wicketless games", text=f"no wicket in {h['n'] - h['x']} of {h['n']} innings bowled in {c}")))

        def pick(l, most):
            got, seen, per = [], set(), collections.Counter()
            for s, f in sorted(l, key=lambda x: -x[0]):
                key = (f["disc"], f["ph"])
                if key in seen or per[f["k"]] >= 2 or s < .42: continue
                seen.add(key); per[f["k"]] += 1; got.append(f)
                if len(got) == most: break
            return got
        gs = pick(good, 3)
        taken = {(f["disc"], f["ph"]) for f in gs}
        bs = pick([(s, f) for s, f in bad if (f["disc"], f["ph"]) not in taken], 2)
        lines = []
        for sg, l in ((1, gs), (-1, bs)):
            for f in l:
                head, text = (f["head"], f["text"]) if "head" in f else (HEAD[(f["disc"], f["ph"])], line(f))
                lines.append([sg, head, text])
                refs.setdefault(pid, []).append({x: (list(y) if isinstance(y, tuple) else y) for x, y in f.items()} | {"text": text, "hid": hid.get(pid)})
        # Nothing stands out, or hardly any data: say what there is, plainly.
        def plain(tot, disc, n):
            if tot[1 if disc == "bat" else 0] < MIN_BALLS: return None
            if disc == "bat": return f"{tot[0]} run{'' if tot[0] == 1 else 's'} at strike rate {100 * tot[0] / tot[1]:.0f}"
            return f"{tot[2]} wicket{'' if tot[2] == 1 else 's'} at {6 * tot[1] / tot[0]:.1f} an over"
        if len(lines) < 3:
            groups = {}
            for x in g:
                for k in x[1]: groups.setdefault(k, []).append(x)
            have = {tuple(f["k"]) for f in gs + bs}
            fresh = [k for k in groups if k[0] != "T20Is" and "together" not in k[1] and k not in have and meta[k]["last"] >= "2025-01"]
            big = [k for k in fresh if len(groups[k]) >= 3] or fresh
            if not big and not lines:        # nothing recent: his latest tournament
                big = sorted((k for k in groups if k[0] != "T20Is" and "together" not in k[1]), key=lambda k: meta[k]["last"])[-1:]
            for k in sorted(big, key=lambda k: (-(meta[k]["last"] >= "2025-10"), -len(groups[k]) * meta[k]["w"])):
                if len(lines) >= 3: continue
                t2 = {}
                for x in groups[k]:
                    for key, v in x[2].items(): add(t2, key, v)
                d1 = ["bowl", "bat"] if role in ("BOWL", "AR") else ["bat"]
                parts = [plain(total(t2, d), d, 0) for d in d1]
                parts = [x for x, d in zip(parts, d1) if x and (role != "BOWL" or d == "bowl")]
                if parts:
                    nm = len(groups[k])
                    lines.append([0, comp_label(*k), f"{', '.join(parts)} in {nm} match{'' if nm == 1 else 'es'}"])
            # Too little in any one tournament: put his T20s since Jan 2025 together.
            if not lines:
                parts = [plain(t, d, 0) for t, d in ((rb, "bat"), (ro, "bowl")) if role == "AR" or (d == "bowl") == (role == "BOWL")]
                parts = [x for x in parts if x]
                if parts: lines.append([0, "All T20s since Jan 2025", f"{', '.join(parts)} in {len(recent)} matches"])
        nT = len(g)
        o = {"n": nT}
        if lines: o["h"] = lines
        l10 = g[-10:]
        if l10:
            t10 = {}
            for x in l10:
                for key, v in x[2].items(): add(t10, key, v)
            parts = [plain(total(t10, d), d, 0) for d in (["bowl"] if role == "BOWL" else ["bat"] if role in ("BAT", "WK") and total(t10, "bowl")[0] < MIN_BALLS else ["bat", "bowl"])]
            parts = [x for x in parts if x]
            if parts: o["l"] = [len(l10), l10[-1][0], ", ".join(parts)]
        if len(recent) >= 5:
            b = [tab.get(("bat", ph), ZERO["bat"]) for ph in PH]; w = [tab.get(("bowl", ph), ZERO["bowl"]) for ph in PH]
            t = {}
            if role != "BOWL": t["bat"] = [[round(100 * v[0] / v[1]), v[0]] if v[1] >= MIN_BALLS else None for v in b]
            if role in ("BOWL", "AR") or ro[0] >= 180: t["bowl"] = [[round(6 * v[1] / v[0], 1), v[2]] if v[0] >= MIN_BALLS else None for v in w]
            t = {d: v for d, v in t.items() if any(v)}
            if t: o["p"] = t
        if g and "h" not in o and "l" not in o:
            what = {"BOWL": "overs", "AR": "overs and balls"}.get(role, "balls")
            o["h"] = [[0, "Too little to judge", f"too few {what} in {nT} T20{'' if nT == 1 else 's'} on record"]]
        out[pid] = o
    res = {"upTo": upto, "since": SINCE, "source": "Cricsheet (cricsheet.org)" + (", Highlightly (highlightly.net)" if hid else ""),
           "cards": sorted(" ".join(k) for k, q in meta.items() if q.get("cards")), "players": out}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(res, f, separators=(",", ":"), ensure_ascii=False)
    print("matches with a pool player:", used_n, "| up to", upto, "| T20 player-matches:", sum(len(x) for x in games.values()))
    if a.study:
        os.makedirs(a.study, exist_ok=True)
        json.dump(refs, open(os.path.join(a.study, "refs.json"), "w"), ensure_ascii=False)
        with open(os.path.join(a.study, "report.txt"), "w") as f:
            f.write("USED\n" + "\n".join(f"{n} {k}" for k, n in used.most_common()) + "\nRANKED\n")
            for k, q in sorted(ranked.items()): f.write(f"{k} matches {q['n']} last {q['last']}\n")
            for k in (("IPL", "2026"), ("IPL", "2025"), ("SMAT", "2026/27"), ("T20 World Cup", "2026")):
                if k not in T: continue
                for d, c in (("bat", 0), ("bowl", 2)):
                    top = sorted(T[k].items(), key=lambda x: -total(x[1], d)[c])[:6]
                    f.write(f"TOP {k} {d}: " + "; ".join(f"{names(p, ids)} {total(t, d)}" for p, t in top) + "\n")
            for p in pool:
                o = out[p["id"]]
                f.write(f"\n{p['name']} ({p['role']}, {p['team']}) {dict(apps[p['id']])}\n")
                for s, h, t in o.get("h", []): f.write(f"  {'+-~'[0 if s > 0 else 1 if s < 0 else 2]} {h}: {t}\n")
                if o.get("l"): f.write(f"  last {o['l']}\n")
                if o.get("p"): f.write(f"  phases {o['p']}\n")


def names(p, ids):
    return next((k for k, v in ids.items() if v and v[0] == p), p)


if __name__ == "__main__":
    main()
