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
# Base prices set by hand for any player whose salary is missing (none since the 16 Dec 2026 squads).
BASE_OVERRIDES = {}
_UNUSED = {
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


MARQUEE_COUNT = 16   # biggest names, split into Marquee sets
SET_SIZE = 10        # players per set after the marquee sets
MARQUEE_SET_SIZE = 8
GROUPS = [  # (key, label) in auction order, like the real IPL auction
    ("BAT", "Batters"), ("AR", "All-rounders"), ("WK", "Wicketkeepers"),
    ("FAST", "Fast bowlers"), ("SPIN", "Spinners"),
]


def read_tags():
    tags, cur = {}, None
    path = os.path.join(ROOT, "scripts", "player_tags.txt")
    if not os.path.exists(path):
        return tags
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            cur = tags.setdefault(line[1:-1], set())
        elif cur is not None:
            cur.add(line)
    return tags


def make_sets(players, tags):
    """Give every player a set: Marquee first, then capped and uncapped groups by role."""
    spin, uncapped, marq = tags.get("spin", set()), tags.get("uncapped", set()), tags.get("marquee", set())
    worth = lambda p: (p["salary"] if p["salary"] is not None else p["base"] * 8, p["base"])
    ranked = sorted(players, key=worth, reverse=True)
    top = [p for p in ranked if p["name"] in marq]
    top += [p for p in ranked if p not in top and p["name"] not in uncapped][: max(0, MARQUEE_COUNT - len(top))]
    names, sets = [], []

    def add(label, group, size):
        group = sorted(group, key=worth, reverse=True)
        n = -(-len(group) // size)   # as few sets as fit, then spread players evenly across them
        chunks = [group[i * len(group) // n:(i + 1) * len(group) // n] for i in range(n)]
        for n, chunk in enumerate(chunks, 1):
            names.append(label + (f" {n}" if len(chunks) > 1 else ""))
            for p in chunk:
                p["set"] = len(names) - 1

    add("Marquee", top, MARQUEE_SET_SIZE)
    rest = [p for p in players if p not in top]
    for p in rest:
        p["capped"] = p["name"] not in uncapped
    for capped in (True, False):
        for key, label in GROUPS:
            def kind(p):
                if p["role"] != "BOWL":
                    return p["role"]
                return "SPIN" if p["name"] in spin else "FAST"
            group = [p for p in rest if p["capped"] == capped and kind(p) == key]
            if group:
                add(("" if capped else "Uncapped ") + (label if capped else label.lower()), group, SET_SIZE)
    for p in players:
        p.pop("capped", None)
    return names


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
    tags = read_tags()
    known = {p["name"] for p in players}
    for heading, names in tags.items():
        for n in sorted(names - known):
            print(f"Note: {n!r} in player_tags.txt [{heading}] is not in the pool")
    set_names = make_sets(players, tags)
    players.sort(key=lambda p: (p["team"], p["name"]))
    out = {"season": "2027", "teams": TEAMS, "sets": set_names, "players": players}
    with open(os.path.join(ROOT, "data", "players.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    print(f"Wrote {len(players)} players in {len(set_names)} sets")
    for i, n in enumerate(set_names):
        print(f"  {n}: " + ", ".join(p["name"] for p in players if p["set"] == i))


if __name__ == "__main__":
    main()
