"""Which source id belongs to which pool player, shown by the same figures in the same match in both sources."""
import json,glob,sys,collections,datetime
sys.path.insert(0,"hl")
from cards import *
ids=json.load(open("scripts/person_ids.json"));pid={v[0]:k for k,v in ids.items() if v};pool={p["id"]:p for p in json.load(open("data/players.json"))["players"]}
C=load("/tmp/cs/all.zip","Syed Mushtaq Ali Trophy","2026/27")+load("/tmp/cs/all.zip","Indian Premier League","2026")
K=[(m["info"]["dates"][0],cs(m)) for m in C]
link=collections.defaultdict(collections.Counter);nm={};how=collections.Counter()
for d in ("/tmp/hlb","/tmp/hl"):
    for f in glob.glob(d+"/*.json"):
        r=json.load(open(f))
        if isinstance(r,dict) and "data" in r: continue
        m=r[0] if isinstance(r,list) else r
        for s in m.get("statistics") or []:
            for x in s["team"].get("inningBatsmen") or []: how[(x.get("dismissalStatus"),bool(x.get("balls")))]+=1
        if d!="/tmp/hlb": continue
        H=hl(m);sig=lambda I:{(b["r"],b["b"],b["f"],b["s"]) for i in I for b in i["bat"] if b["b"]}
        dt=datetime.date.fromisoformat(m["startDate"][:10])
        c=max((k for k in K if abs((datetime.date.fromisoformat(k[0])-dt).days)<=1),key=lambda k:len(sig(k[1])&sig(H)),default=(0,[]))[1]
        if len(sig(c)&sig(H))<8 or len(c)!=len(H): print("skip",m["startDate"]);continue
        for p,q in zip(H,c):
            for w,cols in (("bat",("r","b","f","s")),("bowl",("b","r","w"))):
                k=lambda y:tuple(y[z] or 0 for z in cols)
                cp,cq=collections.Counter(map(k,p[w])),collections.Counter(map(k,q[w]))
                for a in p[w]:
                    for b in q[w]:
                        if k(a)==k(b) and cp[k(a)]==cq[k(b)]==1 and sum(k(a))>3 and like(a["name"],b["name"])>.5 or (k(a)==k(b) and like(a["name"],b["name"])>1.3): link[a["id"]][b["id"]]+=1;nm[a["id"]]=a["name"]
print("status words",dict(how))
o={}
for h,c in link.items():
    for p,n in c.items():
        if p in pid: o.setdefault(pid[p],[]).append((h,nm[h],n,len(c)))
print("LINKS",json.dumps(o,ensure_ascii=False))
