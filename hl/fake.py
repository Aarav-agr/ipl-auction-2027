"""Turns Cricsheet's own SMAT 2026/27 into scorecards, builds from those, and checks whole-innings numbers come out the same."""
import json,os,sys,subprocess
sys.path[:0]=["hl","scripts"]
os.makedirs("/tmp/fk",exist_ok=True)
import fetch_scorecards as fs, cards
fs.DIR="/tmp/fk"
C=cards.load("/tmp/cs/all.zip","Syed Mushtaq Ali Trophy","2026/27")
lst=[]
for n,m in enumerate(C):
    i=m["info"]; full={v:k for k,v in i["registry"]["people"].items()}
    g={"id":n,"startDate":i["dates"][0]+"T","homeTeam":{"name":i["teams"][0]},"awayTeam":{"name":i["teams"][1]},"state":{"description":"Finished"}}
    lst.append(g); st=[]
    I=cards.cs(m)
    for x in I:
        bat=[dict(player=dict(id=b["id"],name=b["name"]),runs=b["r"],balls=b["b"],fours=b["f"],sixes=b["s"],dismissalStatus=b["how"] or "not out") for b in x["bat"]]
        bat+=[dict(player=dict(id=i["registry"]["people"][p],name=p),runs=None,balls=None,fours=None,sixes=None,dismissalStatus=None) for p in i["players"][x["team"]] if p not in {b["name"] for b in x["bat"]}]
        st.append({"team":{"name":x["team"],"inningBatsmen":bat,"inningBowlers":[dict(player=dict(id=w["id"],name=w["name"]),overs=w["b"]//6+w["b"]%6/10,concededRuns=w["r"],wickets=w["w"]) for w in x["bowl"]]}})
    json.dump([{**g,"statistics":st}],open(fs.path_of(f"/matches/{n}",{})[1],"w"))
json.dump({"data":lst,"pagination":{"totalCount":len(lst)}},open(fs.path_of("/matches",dict(leagueId=1,season=1,limit=100,offset=0))[1],"w"))
src=open("scripts/build_analysis.py").read().replace('q["n"] >= 60}','q["n"] >= 60 and k != ("SMAT", "2026/27")}')
os.makedirs("/tmp/ft/scripts",exist_ok=True);os.system("cp -r data /tmp/ft/; cp scripts/*.json scripts/verify_analysis.py /tmp/ft/scripts/")
open("/tmp/ft/scripts/build_analysis.py","w").write(src)
f=open("scripts/fetch_scorecards.py").read();a=f.index("SEASONS = [");b=f.index("]\n",a)
open("/tmp/ft/scripts/fetch_scorecards.py","w").write(f[:a]+'SEASONS = [((1, 1), ("SMAT", "2026/27", .85))'+f[b:])
ids=json.load(open("scripts/person_ids.json"));json.dump({k:v[0] for k,v in ids.items() if v},open("/tmp/ft/scripts/highlightly_ids.json","w"))
print(subprocess.run("cd /tmp/ft && python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --cards /tmp/fk --out /tmp/ft/a.json --study /tmp/ft/s && python3 scripts/verify_analysis.py /tmp/cs/all.zip /tmp/ft/s/refs.json /tmp/fk /tmp/ft/a.json",shell=True,capture_output=True,text=True).stdout[-1500:])
import glob
A=json.load(open("/tmp/ft/a.json"))["players"]
subprocess.run("python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --out /tmp/ft/b.json --study /tmp/ft/s2",shell=True)
R=lambda p:{(k,f["disc"],f["ph"],f.get("met"),f["text"]) for k,l in json.load(open(p)).items() for f in l if tuple(f["k"])==("SMAT","2026/27") and f["ph"]=="all" }
x,y=R("/tmp/ft/s/refs.json"),R("/tmp/ft/s2/refs.json")
T=lambda s:{(k,m):t for k,d,h,m,t in s}
x,y=T(x),T(y);both=x.keys()&y.keys()
print("whole-innings SMAT lines in both builds",len(both),"worded differently",[(k,x[k],y[k]) for k in both if x[k]!=y[k]][:8],"only cards",len(x.keys()-y.keys()),"only balls",len(y.keys()-x.keys()))
B=json.load(open("/tmp/ft/b.json"))["players"]
print("last-10 lines different",[(k,A[k].get("l"),B[k].get("l")) for k in A if A[k].get("l")!=B[k].get("l")][:8],"match counts different",[k for k in A if A[k]["n"]!=B[k]["n"]][:8])
