import api, json
def shape(x, d=0):
    if isinstance(x, dict): return {k: shape(v, d+1) for k, v in x.items()} if d < 7 else "{}"
    if isinstance(x, list): return [shape(x[0], d+1), len(x)] if x else []
    return type(x).__name__
try:
    a = api.get("/leagues", countryCode="IN", limit=100)
    print("plan", a.get("plan"), a.get("pagination"))
    L = a["data"]
    for l in L: print(l["id"], l["name"], l["seriesType"], [s["season"] for s in l["seasons"]])
    s = next(l for l in L if "mushtaq" in l["name"].lower())
    for y in sorted({z["season"] for z in s["seasons"]}, reverse=True)[:4]:
        m = api.get("/matches", leagueId=s["id"], season=y, limit=100)
        d = m["data"]
        print("SMAT", y, m["pagination"], m["plan"], len(d), sorted({x["startDate"][:10] for x in d})[::max(1, len(d)-1)], {x["state"]["description"] for x in d})
        if d:
            z = api.get(f"/matches/{d[-1]['id']}"); z = z[0] if isinstance(z, list) else z
            st = z.get("statistics") or []
            print("  scorecard innings", len(st), "batters", [len(i["team"].get("inningBatsmen") or []) for i in st], "bowlers", [len(i["team"].get("inningBowlers") or []) for i in st])
            if y == max(q["season"] for q in s["seasons"]): print(json.dumps(shape(z))[:5000])
except (api.Stop, StopIteration) as e: print("STOPPED:", e or "no SMAT in list")
print("requests used now", api.used, "left today", api.left)
