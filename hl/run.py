import api, json, collections
WANT=("mushtaq","tnpl","tamil nadu premier","maharaja","andhra premier","uttar pradesh","bengal","kerala","delhi premier","mumbai","maharashtra","saurashtra","pondicherry","madhya","chhattisgarh","rajasthan","punjab","odisha","assam","vidarbha","hyderabad","jharkhand","baroda","legends","ipl")
try:
    L=api.get("/leagues",countryCode="IN",limit=100)["data"]+api.get("/leagues",countryCode="IN",limit=100,offset=100)["data"]
    for l in L[100:]: print(l["id"], l["name"], l["seriesType"], [s["season"] for s in l["seasons"]])
    ids=[(l["id"],l["name"],s["season"]) for l in L for s in l["seasons"] if any(w in l["name"].lower() for w in WANT) and "women" not in l["name"].lower() and "legends" not in l["name"].lower() and s["season"]>=(2024 if "mushtaq" in l["name"].lower() else 2025)]
    for i,n,y in ids:
        d=[];o=0
        while True:
            m=api.get("/matches",leagueId=i,season=y,limit=100,offset=o); d+=m["data"]; o+=100
            if o>=m["pagination"]["totalCount"]: break
        print(i,n,y,len(d),min((x["startDate"][:10] for x in d),default=""),max((x["startDate"][:10] for x in d),default=""),dict(collections.Counter(x["state"]["description"] for x in d)),{x.get("format") for x in d})
except api.Stop as e: print("STOPPED:",e)
print("requests used now",api.used,"left today",api.left)
