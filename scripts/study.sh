set -e
python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --out study/analysis.json --study study
cp data/points.json /tmp/o.json
python3 scripts/verify_analysis.py /tmp/cs/all.zip study/refs.json
echo ok
