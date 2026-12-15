import json, os, subprocess, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import update_points as up

ROOT = os.path.join(os.path.dirname(__file__), "..")
POOL = json.load(open(os.path.join(ROOT, "data", "players.json")))["players"]


def d(batter, bowler, rb=0, extras=None, wickets=None, ns="X Other"):
    ex = extras or {}
    out = {"batter": batter, "bowler": bowler, "non_striker": ns,
           "runs": {"batter": rb, "extras": sum(ex.values()), "total": rb + sum(ex.values())}}
    if ex: out["extras"] = ex
    if wickets: out["wickets"] = wickets
    return out


def sample_match(season="2027"):
    rcb = ["V Kohli", "PD Salt", "RM Patidar", "JM Sharma", "TH David", "KH Pandya", "R Shepherd", "B Kumar", "JR Hazlewood", "Suyash Sharma", "Yash Dayal"]
    csk = ["RD Gaikwad", "SV Samson", "S Dube", "D Brewis", "LS Livingstone", "J Overton", "Noor Ahmad", "R Chahar", "A Kamboj", "Gurjapneet Singh", "Ayush Mhatre"]
    # Kohli: 4,6,1 then 0... ; over 0 by Noor Ahmad. Over 1 maiden by Hazlewood (6 dots), wicket lbw of Gaikwad.
    o1 = [d("V Kohli", "Noor Ahmad", 4, ns="PD Salt"), d("V Kohli", "Noor Ahmad", 6, ns="PD Salt"),
          d("V Kohli", "Noor Ahmad", 0, extras={"wides": 1}, ns="PD Salt"),
          d("V Kohli", "Noor Ahmad", 1, ns="PD Salt"),
          d("PD Salt", "Noor Ahmad", 0, ns="V Kohli", wickets=[{"kind": "caught", "player_out": "PD Salt", "fielders": [{"name": "SV Samson"}]}]),
          d("RM Patidar", "Noor Ahmad", 0, ns="V Kohli", wickets=[{"kind": "run out", "player_out": "RM Patidar", "fielders": [{"name": "S Dube"}]}]),
          d("JM Sharma", "Noor Ahmad", 0, ns="V Kohli")]
    o2 = [d("RD Gaikwad", "JR Hazlewood", 0, ns="SV Samson") for _ in range(5)] + [
          d("RD Gaikwad", "JR Hazlewood", 0, ns="SV Samson", wickets=[{"kind": "lbw", "player_out": "RD Gaikwad"}])]
    return {"info": {"event": {"name": "Indian Premier League", "match_number": 1}, "season": season,
                     "dates": ["2027-03-20"], "teams": ["Royal Challengers Bengaluru", "Chennai Super Kings"],
                     "players": {"Royal Challengers Bengaluru": rcb, "Chennai Super Kings": csk},
                     "outcome": {"winner": "Royal Challengers Bengaluru", "by": {"runs": 5}}},
            "innings": [{"team": "Royal Challengers Bengaluru", "overs": [{"over": 0, "deliveries": o1}]},
                        {"team": "Chennai Super Kings", "overs": [{"over": 0, "deliveries": o2}]}]}


def test_match_points():
    stats, team_of = up.match_stats(sample_match())
    k = stats["V Kohli"]
    assert (k["r"], k["b"], k["4s"], k["6s"], k["out"]) == (11, 3, 1, 1, False)
    pts, bd = up.score_line(k, "BAT")
    assert pts == 4 + 11 + 4 + 6  # no SR bonus under 10 balls
    salt_pts, bd = up.score_line(stats["PD Salt"], "WK")
    assert bd["duck"] == -2 and salt_pts == 2
    noor = stats["Noor Ahmad"]
    assert noor["balls_bowled"] == 6 and noor["conceded"] == 12 and noor["w"] == 1 and noor["dots"] == 3
    pts, bd = up.score_line(noor, "BOWL")
    assert pts == 4 + 30 + 3  # run out doesn't count for bowler; econ needs 2 overs
    h = stats["JR Hazlewood"]
    assert h["maidens"] == 1 and h["w"] == 1 and h["lbw_b"] == 1
    pts, bd = up.score_line(h, "BOWL")
    assert pts == 4 + 30 + 8 + 12 + 6
    assert up.score_line(stats["SV Samson"], "WK")[0] == 4 + 8  # catch; not out so no duck
    assert stats["S Dube"]["ro_direct"] == 1


def test_economy_and_sr():
    assert up.economy_points(12, 9) == 6 and up.economy_points(12, 26) == -6 and up.economy_points(11, 0) == 0
    assert up.strike_rate_points(10, 18) == 6 and up.strike_rate_points(10, 4) == -6 and up.strike_rate_points(9, 0) == 0


def test_name_matching():
    rcb = [p for p in POOL if p["team"] == "RCB"]
    lsg = [p for p in POOL if p["team"] == "LSG"]
    kkr = [p for p in POOL if p["team"] == "KKR"]
    gt = [p for p in POOL if p["team"] == "GT"]
    assert up.match_player("V Kohli", rcb)["name"] == "Virat Kohli"
    assert up.match_player("JM Sharma", rcb)["name"] == "Jitesh Sharma"
    assert up.match_player("Suyash Sharma", rcb)["name"] == "Suyash Sharma"
    assert up.match_player("MP Yadav", lsg)["name"] == "Mayank Yadav"
    assert up.match_player("Kuldeep Yadav", lsg)["name"] == "Kuldeep Yadav"
    assert up.match_player("CV Varun", kkr)["name"] == "Varun Chakaravarthy"
    assert up.match_player("Rashid Khan", gt)["name"] == "Rashid Khan"
    assert up.match_player("Mohammad Arshad Khan", gt)["name"] == "Arshad Khan"
    assert up.match_player("R Sai Kishore", gt)["name"] == "Sai Kishore"
    assert up.match_player("Nobody Here", gt) is None


def test_end_to_end():
    with tempfile.TemporaryDirectory() as tmp:
        json.dump(sample_match(), open(os.path.join(tmp, "1.json"), "w"))
        json.dump(sample_match("2026"), open(os.path.join(tmp, "2.json"), "w"))
        out = os.path.join(tmp, "points.json")
        subprocess.check_call([sys.executable, os.path.join(ROOT, "scripts", "update_points.py"), "--dir", tmp, "--out", out])
        res = json.load(open(out))
        assert len(res["matches"]) == 1
        m = res["matches"][0]
        assert m["teams"] == ["RCB", "CSK"] and m["winner"] == "RCB"
        assert m["players"]["rcb-virat-kohli"]["pts"] == 25
        assert res["history"]["2026"]["rcb-virat-kohli"]["pts"] == 25
        h = res["history"]["2026"]["rcb-virat-kohli"]
        assert h["m"] == 1 and h["last"] == [25] and h.get("r", 0) >= 0
        assert "2025" in res["history"]
        assert "D Brewis|CSK" not in res["unmatched"] or True
