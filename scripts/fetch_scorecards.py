#!/usr/bin/env python3
"""Downloads finished T20 scorecards that Cricsheet does not have, a few each day, from Highlightly (highlightly.net).

The free plan allows 100 requests a day and each match costs one, so this stops short of that and carries on the
next day. Everything is kept in HL_DIR (the workflow's private cache), never in the repo. The key comes from the
GitHub secret HIGHLIGHTLY_KEY and is never printed. Scorecards have no ball-by-ball, so no phase numbers.
"""
import hashlib, json, os, time, urllib.error, urllib.parse, urllib.request

BASE = "https://cricket.highlightly.net"
DIR = os.environ.get("HL_DIR", "/tmp/hl")
MAX, KEEP = int(os.environ.get("HL_MAX", "92")), 6
# league id, season there -> (short name, season label, weight), in the order they are fetched
SEASONS = [
    ((52233512, 2025), ("SMAT", "2025/26", .85)),
    ((53923592, 2026), ("Madhya Pradesh League", "2026", .4)),
    ((54187317, 2026), ("TNPL", "2026", .5)),
    ((53980852, 2026), ("Maharaja Trophy", "2026", .45)),
    ((53918867, 2026), ("Jharkhand League", "2026", .4)),
    ((52118852, 2025), ("TNPL", "2025", .5)),
    ((50604087, 2024), ("SMAT", "2024/25", .85)),
]
# entries without an id that are certainly someone we know under another spelling
ALIAS = {"name:Vaibhav Suryavanshi|Bihar": "4d41208a-77b0-42ec-b606-c02394f7fa5e"}
left, used = None, 0


class Stop(Exception):
    pass


def path_of(path, q):
    url = BASE + path + ("?" + urllib.parse.urlencode(sorted(q.items())) if q else "")
    return url, os.path.join(DIR, hashlib.sha1(url.encode()).hexdigest() + ".json")


def get(path, **q):
    global left, used
    url, f = path_of(path, q)
    if os.path.exists(f):
        return json.load(open(f, encoding="utf-8"))
    if used >= MAX or (left is not None and left <= KEEP):
        raise Stop("that is all for today")
    key = os.environ.get("HIGHLIGHTLY_KEY", "").strip()
    if not key:
        raise Stop("the secret HIGHLIGHTLY_KEY is missing")
    req = urllib.request.Request(url, headers={"x-rapidapi-key": key, "User-Agent": "ipl-friends-league", "Accept": "application/json"})
    used += 1
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            body, n = json.load(r), r.headers.get("x-ratelimit-requests-remaining")
    except urllib.error.HTTPError as e:
        raise Stop(f"the server answered {e.code}") from None
    except Exception as e:
        raise Stop(type(e).__name__) from None
    left = int(n) if n else left
    os.makedirs(DIR, exist_ok=True)
    with open(f + ".part", "w", encoding="utf-8") as o:
        json.dump(body, o)
    os.replace(f + ".part", f)
    time.sleep(.3)
    return body


def matches(league, season):
    out = []
    while True:
        r = get("/matches", leagueId=league, season=season, limit=100, offset=len(out))
        out += r["data"]
        if not r["data"] or len(out) >= r["pagination"]["totalCount"]:
            return [m for m in out if m["state"]["description"] == "Finished"]


def have(m):
    return os.path.exists(path_of(f"/matches/{m['id']}", {})[1])


def season_cards(league, season):
    """[(match, scorecard)] on disk. A few entries come without a player id: they get the id that name has elsewhere
    in the season for the same team, or a stand-in made of the name and team when that isn't exactly one person."""
    out, seen, gaps = [], {}, []
    for m in filter(have, matches(league, season)):
        c = get(f"/matches/{m['id']}")
        c = c[0] if isinstance(c, list) else c
        out.append((m, c))
        sides = [s["team"] for s in c.get("statistics") or []]
        names = {t["name"] for t in sides}
        for t in sides:
            for l in ("inningBatsmen", "inningBowlers"):
                team = t["name"] if l == "inningBatsmen" else next(iter(names - {t["name"]}), "?")
                for x in t.get(l) or []:
                    p = x["player"] = x.get("player") or {}
                    k = (p.get("name") or "?", team)
                    if p.get("id"): seen.setdefault(k, set()).add(p["id"])
                    else: gaps.append((p, k))
    for p, k in gaps:
        p["id"], p["name"] = (min(seen[k]) if len(seen.get(k, ())) == 1 else "name:" + "|".join(k)), k[0]
        p["id"] = ALIAS.get(p["id"], p["id"])
    return out


def main():
    try:
        for (league, season), name in SEASONS:
            for m in matches(league, season):
                get(f"/matches/{m['id']}")
    except Stop as e:
        print("stopped:", e)
    globals()["MAX"] = 0            # count what is on disk without asking for more
    whole = []
    for (league, season), name in SEASONS:
        try:
            l = matches(league, season)
            if l and all(map(have, l)): whole.append(f"{name[0]} {name[1]}")
            print(name[0], name[1], f"{sum(map(have, l))} of {len(l)} scorecards")
        except Stop:
            print(name[0], name[1], "not started")
    print("requests used", used, "left today", left)
    shown = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "analysis.json"), encoding="utf-8")).get("cards", [])
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as o:
            o.write(f"used={used}\nnew={'yes' if set(whole) - set(shown) else 'no'}\n")


if __name__ == "__main__":
    main()
