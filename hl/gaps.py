import sys,collections;sys.path.insert(0,"scripts");import fetch_scorecards as fs
fs.DIR="/tmp/hl";fs.MAX=0
n=collections.Counter();c=fs.season_cards(52233512,2025)
for m,k in c:
    st=k.get("statistics") or [];n["matches"]+=1;n["innings %d"%len(st)]+=1
    for s in st:
        t=s["team"];b=sum(x.get("runs") or 0 for x in t.get("inningBatsmen") or []);w=sum(x.get("concededRuns") or 0 for x in t.get("inningBowlers") or []);e=t.get("extras") or 0;by=(t.get("byes") or 0)+(t.get("legByes") or 0)
        n["adds up" if b+e==w+by else "off"]+=1
        if b+e!=w+by: print(m["startDate"][:10],t["name"],b,e,w,by)
print(dict(n))
