#!/usr/bin/env python3
"""Build data/players.json, the auction player pool.

Reads scripts/retained_2027.txt (IPL's official retained list) and, once the real
IPL auction is done, scripts/auction_buys_2027.txt (same format, salary = price paid).
Run:  python3 scripts/build_players.py
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = ["scripts/retained_2027.txt", "scripts/auction_buys_2027.txt"]
TEAMS = {
    "CSK": "Chennai Super Kings", "DC": "Delhi Capitals", "GT": "Gujarat Titans",
    "KKR": "Kolkata Knight Riders", "LSG": "Lucknow Super Giants", "MI": "Mumbai Indians",
    "PBKS": "Punjab Kings", "RR": "Rajasthan Royals", "RCB": "Royal Challengers Bengaluru",
    "SRH": "Sunrisers Hyderabad",
}
# LSG's salaries did not come through in the IPL's PDF, so their base prices are set by hand.
BASE_OVERRIDES = {
    "Nicholas Pooran": 200, "Mitchell Marsh": 150, "Kuldeep Yadav": 150, "Aiden Markram": 100,
    "Mayank Yadav": 100, "Josh Inglis": 100, "Sam Curran": 100, "Ayush Badoni": 50,
    "Abdul Samad": 50, "Digvesh Rathi": 50, "Mohsin Khan": 50, "Shahbaz Ahmed": 50, "Prince Yadav": 50,
}


def base_from_salary(lakh):
    """Base price (in lakh) for our friends' auction, from the player's real IPL salary."""
    if lakh is None:
        return 30
    if lakh >= 1500: return 200
    if lakh >= 1000: return 150
    if lakh >= 500: return 100
    if lakh >= 200: return 50
    return 30


def slug(name, team):
    return team.lower() + "-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def main():
    players, seen = [], set()
    for rel in SOURCES:
        path = os.path.join(ROOT, rel)
        if not os.path.exists(path):
            continue
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            team, name, role, overseas, salary = (p.strip() for p in line.split("|"))
            if team not in TEAMS:
                raise SystemExit(f"Unknown team {team!r} in {rel}")
            if role not in ("BAT", "WK", "AR", "BOWL"):
                raise SystemExit(f"Unknown role {role!r} for {name}")
            pid = slug(name, team)
            if pid in seen:
                continue
            seen.add(pid)
            sal = int(salary) if salary else None
            players.append({
                "id": pid, "name": name, "team": team, "role": role,
                "overseas": overseas == "1", "salary": sal,
                "base": BASE_OVERRIDES.get(name, base_from_salary(sal)),
            })
    players.sort(key=lambda p: (p["team"], p["name"]))
    out = {"season": "2027", "teams": TEAMS, "players": players}
    with open(os.path.join(ROOT, "data", "players.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    print(f"Wrote {len(players)} players")


if __name__ == "__main__":
    main()
