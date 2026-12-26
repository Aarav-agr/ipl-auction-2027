#!/usr/bin/env python3
"""How many fantasy points each player should score in an IPL season, from all his T20s since January 2025.

The site turns this into the fair price. Writes data/value.json: {"players": {player id: points}}.

    python3 scripts/build_value.py --zip all_json.zip [--cards folder] [--study file]

1. Every T20 is scored with the same Dream11 points as the league (scripts/update_points.py).
2. Points made elsewhere are scaled to what they are worth in the IPL: for each league, players who played both
   show how their IPL average compares. A league with few such players leans on the default in STRENGTH.
3. The rating is a weighted average. An IPL game counts 1; any other game counts ELSEWHERE x its league's strength,
   and all of them together at most CAP games. Games before 2026 count half. PRIOR_GAMES make-believe games of
   PRIOR points are added, so a few good games never make a price.
4. Rating x 14 games x how likely he is to play: his share of IPL games, or, at up to half that, how much good T20
   cricket he played in the last year.
5. One run may move a player by at most STEP, so new data can't make prices jump during an auction.
"""
import argparse, collections, json, os, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_analysis as ba
import update_points as up

SINCE, UNTIL, RECENT = "2025-01-01", "2027-03-01", "2026-01-01"
PRIOR, PRIOR_GAMES, ELSEWHERE, CAP, GAMES, STEP = 16, 5, .4, 10, 14, .08
# default worth of a league's points in the IPL, used until enough players link the two
STRENGTH = {"IPL": 1, "T20 internationals": .9, "SA20": .85, "BBL": .85, "PSL": .85, "The Hundred": .8, "CPL": .8, "ILT20": .8,
            "MLC": .8, "SMAT": .7, "T20 Blast": .7, "BPL": .7, "LPL": .7, "Super Smash": .65, "CSA T20 Challenge": .65}
OTHER = .5


def league(i):
    ev = (i.get("event") or {}).get("name", "")
    if i.get("team_type") == "club":
        return ba.COMPS[ev][0] if ev in ba.COMPS else "other leagues"
    return "T20 internationals" if all(t in ba.FULL for t in i["teams"]) else "other internationals"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", required=True); ap.add_argument("--cards"); ap.add_argument("--study")
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "value.json"))
    a = ap.parse_args()
    load = lambda f: json.load(open(os.path.join(ROOT, f), encoding="utf-8"))
    pool, ids = load("data/players.json")["players"], load("scripts/person_ids.json")
    role = {p["id"]: p["role"] for p in pool}
    pid_of = {v[0]: k for k, v in ids.items() if v}
    log = collections.defaultdict(list)              # player -> [(date, league, points)]
    state, count = collections.defaultdict(set), collections.Counter()
    # what a scorecard doesn't show: dots and maidens per ball, bowled/lbw per wicket, fielding per game
    per_ball, per_wkt, per_game = [0, 0], [0, 0], collections.defaultdict(lambda: [0, 0])
    z = zipfile.ZipFile(a.zip)
    for fn in z.namelist():
        if not fn.endswith(".json"): continue
        m = json.loads(z.read(fn)); i = m["info"]
        if i.get("gender") != "male" or i["match_type"] not in ("T20", "IT20"): continue
        reg, ev, date = i["registry"]["people"], (i.get("event") or {}).get("name", ""), i["dates"][0]
        if ev == "Syed Mushtaq Ali Trophy":
            count[("SMAT", str(i["season"]))] += 1
            for t, ps in i["players"].items():
                for p in ps:
                    if reg.get(p) in pid_of: state[pid_of[reg[p]]].add(ba.plain_name(t))
        if not SINCE <= date < UNTIL or not any(x.get("overs") for x in m.get("innings", [])): continue
        if not any(reg.get(p) in pid_of for ps in i["players"].values() for p in ps): continue
        for name, s in up.match_stats(m)[0].items():
            p = pid_of.get(reg.get(name))
            if not p: continue
            pts, bd = up.score_line(s, role[p])
            log[p].append((date, league(i), pts))
            per_ball[0] += bd.get("dots", 0) + bd.get("maidens", 0); per_ball[1] += s["balls_bowled"]
            per_wkt[0] += bd.get("lbw_bowled", 0); per_wkt[1] += s["w"]
            per_game[role[p]][0] += bd.get("fielding", 0); per_game[role[p]][1] += 1
    if a.cards:
        cards = ba.read_cards(a.cards, {k for k, n in count.items() if n >= 60})
        who, _ = ba.match_people(cards, pool, load("scripts/highlightly_ids.json"), state)
        for c, _, _, date, _, t, listed, _ in cards:
            if not SINCE <= date < UNTIL: continue
            for h in listed:
                p = who.get(h)
                if not p: continue
                s = up.blank_line()
                r, b, f, x, out, _ = t.get((h, "bat", "na"), (0,) * 6); n, conceded, w, _ = t.get((h, "bowl", "na"), (0,) * 4)
                s.update({"r": r, "b": b, "4s": f, "6s": x, "out": bool(out), "batted": (h, "bat", "na") in t, "balls_bowled": n, "conceded": conceded, "w": w})
                pts = up.score_line(s, role[p])[0] + n * per_ball[0] / per_ball[1] + w * per_wkt[0] / per_wkt[1] + per_game[role[p]][0] / per_game[role[p]][1]
                log[p].append((date, c if c in STRENGTH else "other leagues", pts))

    # 2. what a point in each league is worth in the IPL
    avg = {p: {l: [q for _, k, q in g if k == l] for l in {k for _, k, _ in g}} for p, g in log.items()}
    worth, seen = {"IPL": 1.0}, {}
    for l in sorted({k for g in log.values() for _, k, _ in g} - {"IPL"}):
        both = [(min(len(v["IPL"]), len(v[l]), 14), sum(v["IPL"]) / len(v["IPL"]), sum(v[l]) / len(v[l])) for v in avg.values() if len(v.get("IPL", [])) >= 5 and len(v.get(l, [])) >= 5]
        raw = sum(n * x for n, x, _ in both) / sum(n * y for n, _, y in both) if both else None
        base = STRENGTH.get(l, OTHER)
        worth[l] = max(.4, min(1.0, ((raw or 0) * len(both) + base * 12) / (len(both) + 12)))
        seen[l] = (len(both), raw)

    # 3 and 4.
    value, rows = {}, {}
    for p in role:
        g = log.get(p, [])
        w = {True: [0, 0], False: [0, 0]}
        for date, l, pts in g:
            ipl = l == "IPL"
            k = (1 if date >= RECENT else .5) * (1 if ipl else ELSEWHERE * worth[l])
            w[ipl][0] += k; w[ipl][1] += k * pts * worth[l]
        shrink = min(1, CAP / w[False][0]) if w[False][0] else 0
        total = w[True][0] + shrink * w[False][0] + PRIOR_GAMES
        rating = (w[True][1] + shrink * w[False][1] + PRIOR * PRIOR_GAMES) / total
        y = lambda s, e: sum(l == "IPL" and s <= d < e for d, l, _ in g)
        n26, n25 = y("2026-01-01", "2027-01-01"), y("2025-01-01", "2026-01-01")
        busy = sum(worth[l] for d, l, _ in g if d >= RECENT and l != "IPL")
        plays = min(1, max(n26 / GAMES, .7 * n25 / GAMES, .5 * min(1, busy / 20)))
        value[p] = rating * GAMES * (.3 + .7 * plays)
        rows[p] = dict(raw=value[p], rating=rating, plays=plays, ipl=n26 + n25, other=len(g) - n26 - n25)
    # 5.
    try:
        old = json.load(open(a.out, encoding="utf-8"))["players"]
    except (OSError, ValueError, KeyError):
        old = {}
    for p, v in value.items():
        if old.get(p): v = max(old[p] * (1 - STEP), min(old[p] * (1 + STEP), v))
        value[p] = round(v)
    assert len(value) == len(pool) and all(100 <= v <= 2500 for v in value.values()), "a value is out of range, keeping the old file"
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"players": value}, f, separators=(",", ":"))
    print("points in the IPL for one elsewhere:", {l: round(v, 2) for l, v in sorted(worth.items(), key=lambda x: -x[1])})
    print("measured on:", {l: (n, round(r, 2)) for l, (n, r) in seen.items() if n})
    if a.study: json.dump({"rows": rows, "seen": seen, "worth": worth, "ball": per_ball, "wkt": per_wkt, "game": per_game}, open(a.study, "w"))


if __name__ == "__main__":
    main()
