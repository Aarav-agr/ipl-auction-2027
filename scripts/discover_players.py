#!/usr/bin/env python3
"""One-off study: what Cricsheet holds, and which Cricsheet person each pool player could be.
Writes study/coverage.json and study/candidates.txt (summaries only, no match data)."""
import collections, csv, json, os, re, sys, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
zpath, people, names = sys.argv[1:4]
tok = lambda s: [t for t in re.split(r"[^a-z]+", s.lower()) if t]
alias = collections.defaultdict(set)
for r in csv.DictReader(open(people, encoding="utf-8")): alias[r["identifier"]] |= {r["name"], r["unique_name"]}
for r in csv.DictReader(open(names, encoding="utf-8")): alias[r["identifier"]].add(r["name"])
cov = collections.Counter(); last = {}
who = {}
z = zipfile.ZipFile(zpath)
for fn in z.namelist():
    if not fn.endswith(".json"): continue
    i = json.loads(z.read(fn))["info"]
    if i.get("gender") != "male": continue
    ev = (i.get("event") or {}).get("name", "?"); d = i["dates"][-1]; mt = i["match_type"]; tt = i.get("team_type")
    label = f"{mt}|{tt}|{ev if tt == 'club' else ''}|{i.get('season')}"
    cov[label] += 1; last[label] = max(last.get(label, ""), d)
    if d < "2022": continue
    reg = i["registry"]["people"]
    for team, ps in i["players"].items():
        for p in ps:
            w = who.setdefault(reg[p], {"n": collections.Counter(), "t": collections.Counter(), "m": 0, "a": d, "b": d})
            w["n"][p] += 1; w["t"][team] += 1; w["m"] += 1; w["a"] = min(w["a"], d); w["b"] = max(w["b"], d)
os.makedirs(os.path.join(ROOT, "study"), exist_ok=True)
json.dump({k: [v, last[k]] for k, v in sorted(cov.items())}, open(os.path.join(ROOT, "study/coverage.json"), "w"), indent=0)
FULL = {"CSK": "Chennai", "DC": "Delhi", "GT": "Gujarat", "KKR": "Kolkata", "LSG": "Lucknow", "MI": "Mumbai Indians", "PBKS": "Punjab", "RR": "Rajasthan", "RCB": "Royal", "SRH": "Sunrisers"}
out = open(os.path.join(ROOT, "study/candidates.txt"), "w")
for p in json.load(open(os.path.join(ROOT, "data/players.json")))["players"]:
    pt = tok(p["name"]); c = []
    for pid, w in who.items():
        best = 0
        for a in alias[pid] | set(w["n"]):
            at = tok(a); same = [t for t in at if t in pt and len(t) > 2]
            if not same: continue
            s = 2 * len(same)
            rest = [t for t in at if t not in same]; prest = [t for t in pt if t not in same]
            if a.lower() == p["name"].lower(): s += 6
            if at and at[-1] == pt[-1]: s += 2
            if rest and prest and any(r[0] == q[0] for r in rest for q in prest): s += 2
            elif rest and prest: s -= 2
            best = max(best, s)
        if best > 0: c.append((best, w["m"], pid))
    c.sort(reverse=True)
    out.write(f"## {p['id']} {p['name']} {p['role']} {'OS' if p['overseas'] else 'IND'}\n")
    for s, m, pid in c[:5]:
        w = who[pid]
        out.write(f"  {s} {pid} {w['n'].most_common(1)[0][0]} m{m} {w['a'][:7]}..{w['b'][:7]} " + ", ".join(f"{t} {n}" for t, n in w["t"].most_common(5)) + "\n")
