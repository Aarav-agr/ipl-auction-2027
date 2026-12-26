import api,json,sys,collections,datetime
from cards import *
Z="/tmp/cs/all.zip"
def key(t): return norm(t).replace("royal challengers bangalore","royal challengers bengaluru")
def close(a,b): return like(a,b)>1.25 or key(a) in key(b) or key(b) in key(a)
n=collections.Counter();bad=[];link=collections.defaultdict(collections.Counter)
def compare(tag,lid,season,event,cseason,most):
    C=load(Z,event,cseason); d=[]
    for o in (0,100):
        d+=api.get("/matches",leagueId=lid,season=season,limit=100,offset=o)["data"]
        if len(d)<100: break
    d=[x for x in d if x["state"]["description"]=="Finished"]
    seen=set();done=0
    print(tag,"theirs",len(d),"ours",len(C))
    for x in sorted(d,key=lambda x:x["startDate"],reverse=True):
        h,a=x["homeTeam"]["name"],x["awayTeam"]["name"]
        if done>=most: break
        if h in seen and a in seen: continue
        dt=datetime.date.fromisoformat(x["startDate"][:10])
        c=[m for m in C if abs((datetime.date.fromisoformat(m["info"]["dates"][0])-dt).days)<=1 and all(any(close(t,u) for u in (h,a)) for t in m["info"]["teams"])]
        if len(c)!=1:
            n["no twin"]+=1
            if n["no twin"]<6: print("no twin",x["startDate"][:10],h,a,len(c))
            continue
        H=hl(api.get(f"/matches/{x['id']}"));K=cs(c[0]);done+=1;seen|={h,a};n[tag+" matches"]+=1;ok=True
        if len(H)!=len(K): bad.append((h,a,"innings",len(H),len(K)));n["innings differ"]+=1;continue
        for p,q in zip(H,K):
            n["totals"]+=1
            if (p["runs"],p["wkts"])!=(q["runs"],q["wkts"]): n["totals differ"]+=1;ok=False;bad.append((x["startDate"][:10],p["team"],"total",p["runs"],p["wkts"],q["runs"],q["wkts"]))
            for w,cols in (("bat",("r","b","f","s")),("bowl",("b","r","w"))):
                P=[y for y in p[w] if y["name"] and (w=="bowl" or y["b"] or norm(y["how"]) not in ("","did not bat","dnb"))]
                pr,x1,x2=pair(P,q[w])
                for y in x1: bad.append((x["startDate"][:10],w,"only theirs",y["name"],y["r"],y["b"],y.get("how")));n[w+" unpaired theirs"]+=1
                for y in x2: bad.append((x["startDate"][:10],w,"only ours",y["name"],y["r"],y["b"]));n[w+" unpaired ours"]+=1
                for y,k in pr:
                    n[w+" lines"]+=1;link[y["id"]][k["id"]]+=1
                    if [y[c] for c in cols]!=[k[c] for c in cols]: ok=False;n[w+" lines differ"]+=1;bad.append((x["startDate"][:10],w,y["name"],k["name"],[y[c] for c in cols],[k[c] for c in cols]))
        n["matches with a difference"]+=not ok
try:
    compare("SMAT",54128412,2026,"Syed Mushtaq Ali Trophy","2026/27",20)
    compare("IPL",52875307,2026,"Indian Premier League","2026",5)
except api.Stop as e: print("STOPPED",e)
print(dict(n))
print("ids linked",len(link),"to two people",sum(len(v)>1 for v in link.values()),"missing id",None in link)
for b in bad[:60]: print(b)
print("used",api.used,"left",api.left)
