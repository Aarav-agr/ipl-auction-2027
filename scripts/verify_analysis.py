#!/usr/bin/env python3
"""Checks every ranked highlight again from the raw deliveries, with code that shares nothing with build_analysis.py.

    python3 scripts/verify_analysis.py all_json.zip study/refs.json [folder of scorecards]
"""
import json, os, sys, zipfile
from collections import defaultdict
refs = json.load(open(sys.argv[2])); ids = json.load(open("scripts/person_ids.json"))
NAMES = {"IPL": "Indian Premier League", "SMAT": "Syed Mushtaq Ali Trophy", "ILT20": "International League T20", "BBL": "Big Bash League",
         "PSL": "Pakistan Super League", "CPL": "Caribbean Premier League", "The Hundred": "The Hundred Men's Competition", "MLC": "Major League Cricket",
         "BPL": "Bangladesh Premier League", "LPL": "Lanka Premier League", "T20 World Cup": "ICC Men's T20 World Cup", "T20 Asia Cup": "Men's T20 Asia Cup"}
BIG12 = "Afghanistan Australia Bangladesh England India Ireland Pakistan Zimbabwe".split() + ["New Zealand", "South Africa", "Sri Lanka", "West Indies"]
need = {tuple(f["k"]) for l in refs.values() for f in l}
rec = defaultdict(list)     # comp -> [match, person, disc, phase, a, b, c, d, entered in powerplay]
def which(info):
    e = (info.get("event") or {}).get("name", ""); out = []
    for c, s in need:
        if c == "T20Is": ok = info["team_type"] == "international" and info["dates"][0] > "2024-12-31" and set(info["teams"]) <= set(BIG12)
        elif c in ("T20 World Cup", "T20 Asia Cup"): ok = info["team_type"] == "international" and e == NAMES[c] and info["dates"][0].startswith(s)
        elif "together" in s: ok = e == NAMES[c] and str(info["season"]) in s.split()[:3:2]
        elif c == "T20 Blast": ok = "Blast" in e and str(info["season"]) == s
        else: ok = info["team_type"] == "club" and e == NAMES.get(c, c) and str(info["season"]) == s
        if ok: out.append((c, s))
    return out
z = zipfile.ZipFile(sys.argv[1])
for name in z.namelist():
    if not name.endswith(".json"): continue
    m = json.loads(z.read(name)); info = m["info"]
    if info["gender"] != "male" or info["match_type"] not in ("T20", "IT20"): continue
    cs = which(info)
    if not cs: continue
    six = info.get("balls_per_over", 6); reg = info["registry"]["people"]
    usual = 5 if six == 5 else 4 if "Big Bash" in str(info.get("event")) else 6
    came = {}
    for inn in [x for x in m["innings"] if not x.get("super_over")]:
        pp = next((p for p in inn.get("powerplays", []) if p["type"] == "mandatory" and str(p["from"]) == "0.1"), None)
        whole, part = (usual, 0) if not pp else [int(x) for x in str(pp["to"]).split(".")]
        length = usual if not pp else whole + min(1, part / six)
        overs = min(20, max(1, round(length / usual * 20)))
        if inn.get("target", {}).get("overs"): overs = min(20, max(1, int(inn["target"]["overs"])))
        tail = max(1, round(overs * .25))
        for ov in inn.get("overs", []):
            for q, d in enumerate(ov["deliveries"]):
                at = ov["over"]
                early = at < whole or (at == whole and pp and (part >= six or q < part))
                phase = "pp" if early else "death" if at + tail >= overs else "mid"
                x = d.get("extras", {}); r = d["runs"]["batter"]
                b, w = reg[d["batter"]], reg[d["bowler"]]
                for who in (b, reg[d["non_striker"]]): came.setdefault(who, phase)
                outs = [k for k in d.get("wickets", []) if not k["kind"].startswith("retired") or k["kind"] == "retired out"]
                credit = [k for k in outs if k["kind"] not in ("run out", "obstructing the field", "retired out", "hit the ball twice", "handled the ball", "timed out")]
                rows = [[name, b, "bat", phase, r, 0 if "wides" in x else 1, 0, 0]]
                rows += [[name, reg[k["player_out"]], "bat", phase, 0, 0, 1, 0] for k in outs]
                charge = d["runs"]["total"] - x.get("byes", 0) - x.get("legbyes", 0) - x.get("penalty", 0)
                fair = not ("wides" in x or "noballs" in x)
                rows.append([name, w, "bowl", phase, charge, 1 if fair else 0, len(credit), 1 if fair and charge == 0 else 0])
                for c in cs: rec[c] += rows
    for c in cs: rec[(c, "in")].append((name, came))
# Tournaments that came from scorecards replace anything read above.
if len(sys.argv) > 3:
    os.environ["HL_DIR"] = sys.argv[3]; sys.path.insert(0, "scripts")
    import fetch_scorecards as fs
    fs.MAX = 0
    done = set(json.load(open(sys.argv[4] if len(sys.argv) > 4 else "data/analysis.json")).get("cards", []))
    same = {f["hid"]: (ids.get(p) or [f["hid"]])[0] for p, l in refs.items() for f in l if f.get("hid")}
    for key, (c, s, _) in fs.SEASONS:
        if f"{c} {s}" not in done: continue
        rec[(c, s)] = []
        for g in fs.matches(*key):
            if not fs.have(g): continue
            card = fs.get(f"/matches/{g['id']}"); card = card if isinstance(card, dict) else card[0]
            for side in card["statistics"]:
                for b in side["team"].get("inningBatsmen") or []:
                    st = (b.get("dismissalStatus") or "did not bat").lower().replace("-", " ").strip()
                    if b.get("balls") or st not in ("did not bat", "dnb", "absent", "absent hurt"):
                        i = "hl" + str(b["player"]["id"])
                        gone = st not in ("not out", "did not bat") and not (st.startswith("retired") and st != "retired out" and st != "retired")
                        rec[(c, s)].append([g["id"], same.get(i, i), "bat", "?", b.get("runs") or 0, b.get("balls") or 0, int(gone), 0])
                for w in side["team"].get("inningBowlers") or []:
                    i = "hl" + str(w["player"]["id"]); o = float(w.get("overs") or 0)
                    if o or w.get("concededRuns"):
                        rec[(c, s)].append([g["id"], same.get(i, i), "bowl", "?", w.get("concededRuns") or 0, int(o) * 6 + round(o % 1 * 10), w.get("wickets") or 0, 0])
bad = n = 0
cache = {}
def table(c, disc, ph):
    if (c, disc, ph) not in cache:
        t = defaultdict(lambda: [0, 0, 0, 0])
        for _, p, d, h, *v in rec[c]:
            if d == disc and (ph == "all" or h == ph):
                for i in range(4): t[p][i] += v[i]
        games = defaultdict(set)
        for mid, p, d, h, *v in rec[c]:
            if d == disc and (ph == "all" or h == ph): games[p].add(mid)
        for p in t: t[p].append(len(games[p]))
        cache[(c, disc, ph)] = t
    return cache[(c, disc, ph)]
for pid, l in refs.items():
    me = ids[pid][0] if ids.get(pid) else l[0]["hid"]
    for f in l:
        c = tuple(f["k"]); n += 1
        if "head" in f:
            per = defaultdict(lambda: [0, 0, 0, 0])
            for mid, p, d, h, *v in rec[c]:
                if p == me and d == f["disc"]:
                    for i in range(4): per[mid][i] += v[i]
            if f["disc"] == "bat":
                x, k = sum(v[2] > 0 and v[1] <= 10 for v in per.values()), sum(v[1] > 0 or v[2] > 0 for v in per.values())
            else:
                g = [v for v in per.values() if v[1] >= 6]; k = len(g); x = sum(v[2] > 0 for v in g)
                if "no wicket" in f["text"]: x = k - x
            ok = f"{x} of {k} innings" in f["text"] and k >= 10
        else:
            t = table(c, f["disc"], f["ph"]); met = f["met"]
            if met in ("runs", "wkts"):
                i = 0 if met == "runs" else 2; val = t[me][i]; rank = 1 + sum(v[i] > val for v in t.values()); size = len(t)
            else:
                val_of = {"sr": lambda v: -100 * v[0] / v[1], "econ": lambda v: 6 * v[0] / v[1], "dot": lambda v: -100 * v[3] / v[1]}[met]
                q = {p: val_of(v) for p, v in t.items() if v[1] >= f["need"] and v[4] >= 5}
                val = q.get(me); rank = 1 + sum(x < val - 1e-9 for x in q.values()) if val is not None else None; size = len(q); val = abs(val or 0)
            floor = 60 if f["disc"] == "bat" or f["ph"] != "all" else 72
            ok = abs(val - f["val"]) < 1e-6 and rank == f["rank"] and (met in ("runs", "wkts") or size == f["n"]) and t[me][1] >= f["need"] >= floor and t[me][4] >= 5
        if not ok:
            bad += 1
            if bad < 15: print("MISMATCH", pid, f["text"], locals().get("val"), locals().get("rank"))
print(f"checked {n} highlights, {bad} mismatches")
sys.exit(1 if bad else 0)
