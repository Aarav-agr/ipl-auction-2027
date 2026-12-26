"""Players are matched by Cricsheet's person id, never by a shared surname."""
import json, os, subprocess, sys, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def match(season, bowler, pid, team="Royal Challengers Bengaluru"):
    d = {"batter": "A Other", "non_striker": "B Other", "bowler": bowler, "runs": {"batter": 1, "extras": 0, "total": 1}}
    return {"info": {"event": {"name": "Indian Premier League"}, "season": season, "dates": ["2025-04-01"], "teams": [team, "Chennai Super Kings"],
                     "players": {team: [bowler], "Chennai Super Kings": ["A Other", "B Other"]},
                     "registry": {"people": {bowler: pid, "A Other": "x1", "B Other": "x2"}}, "outcome": {}},
            "innings": [{"team": "Chennai Super Kings", "overs": [{"over": 0, "deliveries": [d]}]}]}


def run(tmp_path, m):
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "1.json").write_text(json.dumps(m))
    out = tmp_path / "out.json"
    subprocess.run([sys.executable, os.path.join(ROOT, "scripts/update_points.py"), "--dir", str(tmp_path / "in"), "--out", str(out)], check=True)
    return json.loads(out.read_text())["history"]["2025"]


def test_karn_sharma_is_not_kartik_sharma(tmp_path):
    assert run(tmp_path, match("2025", "KV Sharma", "119678fd")) == {}


def test_rohit_sharma_is_found_by_id(tmp_path):
    assert run(tmp_path, match("2025", "RG Sharma", "740742ef"))["mi-rohit-sharma"]["m"] == 1


def test_ids_are_unique():
    ids = [v[0] for v in json.load(open(os.path.join(ROOT, "scripts/person_ids.json"))).values() if v]
    assert len(ids) == len(set(ids)) == 241
