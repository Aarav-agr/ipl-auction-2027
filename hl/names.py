import json,sys,collections,difflib;sys.path.insert(0,"scripts")
import build_analysis as ba
cards=ba.read_cards("/tmp/hl",set());pool=json.load(open("data/players.json"))["players"];known=json.load(open("scripts/highlightly_ids.json"));an=json.load(open("study/analysis.json"))["players"]
print(collections.Counter((c[0],c[1]) for c in cards))
N={}
for c in cards:
    for h,(n,t) in c[-1].items(): N.setdefault(ba.plain_name(n),set()).add((h,t,c[0]))
app=collections.Counter()
for p in pool:
    a=ba.plain_name(p["name"])
    if p["id"] in known: continue
    m=difflib.get_close_matches(a,N,3,.82)
    if m: print(p["name"],p["team"],"n",an[p["id"]]["n"],[(x,sorted({(t,c) for _,t,c in N[x]}, key=str)[:3]) for x in m])
runs,w=collections.Counter(),collections.Counter();nm={}
for c in cards:
    if c[0]!="SMAT": continue
    nm.update({h:n for h,(n,t) in c[-1].items()})
    for (h,d,_),v in c[5].items(): (runs if d=="bat" else w)[h]+=v[0] if d=="bat" else v[2]
print([(nm[h],x) for h,x in runs.most_common(6)],[(nm[h],x) for h,x in w.most_common(7)])
