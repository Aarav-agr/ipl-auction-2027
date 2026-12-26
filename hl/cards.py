"""Scorecards in one shape, from Highlightly and from Cricsheet, and matching of matches and names."""
import json, re, zipfile, unicodedata, difflib
BOWLER={"bowled","caught","caught and bowled","lbw","stumped","hit wicket"}
def norm(s): return re.sub(r"[^a-z ]"," ",unicodedata.normalize("NFKD",str(s or "")).encode("ascii","ignore").decode().lower()).strip()
def balls(o):
    a,_,b=str(o or 0).partition("."); return int(a or 0)*6+int((b or "0")[:1])
def hl(m):
    m=m[0] if isinstance(m,list) else m
    out=[]
    for s in sorted(m.get("statistics") or [],key=lambda s:s.get("inningNumber") or 0):
        t=s["team"]
        bat=[dict(id=(x["player"] or {}).get("id"),name=(x["player"] or {}).get("name"),r=x.get("runs"),b=x.get("balls"),f=x.get("fours"),s=x.get("sixes"),how=x.get("dismissalStatus")) for x in t.get("inningBatsmen") or []]
        bowl=[dict(id=(x["player"] or {}).get("id"),name=(x["player"] or {}).get("name"),b=balls(x.get("overs")),r=x.get("concededRuns"),w=x.get("wickets")) for x in t.get("inningBowlers") or []]
        out.append(dict(team=t.get("name"),runs=t.get("runs"),wkts=t.get("wickets"),overs=t.get("overs"),bat=bat,bowl=bowl))
    return out
def cs(m):
    reg=m["info"]["registry"]["people"]; out=[]
    for inn in m.get("innings",[]):
        if inn.get("super_over"): continue
        B,W={},{};tot=0;wk=0
        for o in inn.get("overs",[]):
            for d in o["deliveries"]:
                ex=d.get("extras") or {}; r=d["runs"]["batter"]; tot+=d["runs"]["total"]; nb=d["runs"].get("non_boundary")
                for n in (d["batter"],d["non_striker"]): B.setdefault(n,dict(id=reg[n],name=n,r=0,b=0,f=0,s=0,how=None))
                x=B[d["batter"]]; x["r"]+=r; x["b"]+="wides" not in ex; x["f"]+=r==4 and not nb; x["s"]+=r==6 and not nb
                w=W.setdefault(d["bowler"],dict(id=reg[d["bowler"]],name=d["bowler"],b=0,r=0,w=0))
                w["b"]+="wides" not in ex and "noballs" not in ex; w["r"]+=r+ex.get("wides",0)+ex.get("noballs",0)
                for k in d.get("wickets",[]):
                    w["w"]+=k["kind"] in BOWLER; wk+=not k["kind"].startswith("retired h")
                    if k["player_out"] in B: B[k["player_out"]]["how"]=k["kind"]
        out.append(dict(team=inn["team"],runs=tot,wkts=wk,bat=list(B.values()),bowl=list(W.values())))
    return out
def like(a,b):
    a,b=norm(a).split(),norm(b).split()
    if not a or not b: return 0
    s=difflib.SequenceMatcher(None,a[-1],b[-1]).ratio()
    return s+.5*difflib.SequenceMatcher(None," ".join(a)," ".join(b)).ratio()+(.3 if a[0][0]==b[0][0] else 0)+.3*len(set(a)&set(b))
def pair(A,B):
    """Pairs two lists of players by name alone, best first."""
    c=sorted(((like(x["name"],y["name"]),i,j) for i,x in enumerate(A) for j,y in enumerate(B)),reverse=True); ua,ub,o=set(),set(),[]
    for s,i,j in c:
        if i in ua or j in ub or s<.9: continue
        ua.add(i);ub.add(j);o.append((A[i],B[j]))
    return o,[x for i,x in enumerate(A) if i not in ua],[y for j,y in enumerate(B) if j not in ub]
def load(zp,event,season):
    z=zipfile.ZipFile(zp);out=[]
    for f in z.namelist():
        if not f.endswith(".json"): continue
        raw=z.read(f)
        if event.encode() not in raw[:3000]: continue
        m=json.loads(raw);i=m["info"]
        if i["gender"]=="male" and (i.get("event") or {}).get("name")==event and str(i["season"])==season: out.append(m)
    return out
