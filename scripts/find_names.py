import json, sys, zipfile, collections, re, csv
z = zipfile.ZipFile("/tmp/cs/all.zip")
want = re.compile(r"harnoor|sur?ya?vanshi|sooryavanshi|rasikh|tarmale|kamra|dhaliwal|aryaman|navpreet|\bjoon\b|basson|\bdar\b|rahul k|r kumar|kumar r|rohan|onkar|omkar|siddharth|NS Rana|R Rana|N Singh|A Singh|daksh", re.I)
w = {}; indian = collections.defaultdict(set); ev=collections.Counter(); keys=collections.Counter(); pp=collections.Counter(); kinds=collections.Counter(); shot=collections.Counter()
for fn in z.namelist():
    if not fn.endswith(".json"): continue
    m = json.loads(z.read(fn)); i = m["info"]
    if i.get("gender") != "male": continue
    d = i["dates"][-1]; mt = i["match_type"]; e=(i.get("event") or {}).get("name","?")
    if mt in ("T20","IT20"):
        for inn in m["innings"]:
            pp[(e if i.get("team_type")=="club" else "intl", i.get("balls_per_over"), i.get("overs"), str([(p["from"],p["to"],p["type"]) for p in inn.get("powerplays",[]) if p["type"]=="mandatory"]), (inn.get("target") or {}).get("overs"))]+=1
            for o in inn.get("overs",[]):
                for x in o["deliveries"]:
                    for k in x.get("wickets",[]): kinds[k["kind"]]+=1
        if i.get("team_type")=="international" and d>"2025": ev[e]+=1
    if d < "2021": continue
    for t, ps in i["players"].items():
        for p in ps:
            if want.search(p):
                w.setdefault((i["registry"]["people"][p], p), collections.Counter())[f"{t}/{i.get('season')}"] += 1
            if i.get("season")=="2026/27" and "Mushtaq" in e and t in ("Punjab","Delhi","Haryana","Bihar","Mumbai","Maharashtra","Himachal Pradesh","Uttar Pradesh","Chandigarh"): indian[t].add(p)
with open("study/names.txt","w") as f:
    for (i,n),c in sorted(w.items(), key=lambda x:x[0][1]): f.write(f"{i} {n} {dict(c.most_common(4))}\n")
    for t,s in indian.items(): f.write(f"{t}: {sorted(s)}\n")
    f.write(str(ev.most_common(40))+"\n"+str(kinds)+"\n")
    for k,n in pp.most_common(120): f.write(f"{n} {k}\n")
