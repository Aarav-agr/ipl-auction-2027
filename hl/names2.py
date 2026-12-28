import json,sys;sys.path.insert(0,"scripts")
import build_analysis as ba
cards=ba.read_cards("/tmp/hl",set());pool=json.load(open("data/players.json"))["players"];known=json.load(open("scripts/highlightly_ids.json"))
ids=json.load(open("scripts/person_ids.json"));N={}
for c in cards:
    for h,(n,t) in c[-1].items(): N.setdefault((h,ba.plain_name(n)),set()).add((t,c[0]))
exact={n for _,n in N}
for p in pool:
    a=ba.plain_name(p["name"])
    if p["id"] in known or (a in exact and a not in("akash singh","akshat raghuwanshi")): continue
    A=set(a.split());cs=set(ba.plain_name((ids.get(p["id"]) or ["",""])[1]).split())
    for (h,n),t in N.items():
        B=set(n.split())
        if A<=B or (B<=A and len(B)>1) or (len(A&B)>=1 and a.split()[-1]==n.split()[-1] and a[0]==n[0]): print(p["id"],ids.get(p["id"]),"|",h,n,sorted(map(str,t)))
