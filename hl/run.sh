mkdir -p /tmp/k0; echo "<html>busy</html>" > /tmp/bad.zip
echo "-- bad download, no copy"; CRICSHEET_URL=file:///tmp/bad.zip RETRY_WAIT=1 bash scripts/get_cricsheet.sh /tmp/x.zip /tmp/k0; echo "exit $?"
echo "-- real"; bash scripts/get_cricsheet.sh /tmp/x.zip /tmp/k1; echo "exit $?"
echo "-- bad download, good copy"; CRICSHEET_URL=file:///tmp/bad.zip RETRY_WAIT=1 bash scripts/get_cricsheet.sh /tmp/y.zip /tmp/k1; echo "exit $?"
python3 scripts/build_analysis.py --zip /tmp/y.zip --cards /tmp/hl --out study/analysis.json --study study && python3 scripts/verify_analysis.py /tmp/y.zip study/refs.json /tmp/hl study/analysis.json
cp data/value.json study/value.json; python3 scripts/build_value.py --zip /tmp/y.zip --cards /tmp/hl --out study/value.json --study study/value_study.json
python3 hl/names.py
