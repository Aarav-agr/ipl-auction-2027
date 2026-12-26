set -e
cp data/points.json /tmp/old_points.json
python3 - <<'P'
import zipfile
z=zipfile.ZipFile('/tmp/cs/all.zip')
import json
o=zipfile.ZipFile('/tmp/ipl.zip','w')
for n in z.namelist():
    if n.endswith('.json'):
        b=z.read(n)
        if b'Indian Premier League' in b: o.writestr(n,b)
o.close()
P
python3 scripts/update_points.py --zip /tmp/ipl.zip --out /tmp/new_points.json
python3 scripts/diff_history.py /tmp/old_points.json /tmp/new_points.json > study/points_diff.txt
cp /tmp/new_points.json study/new_points.json
python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --out study/analysis.json --study study
echo ok
