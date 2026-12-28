Z=/tmp/cs/all.zip
(python3 scripts/build_analysis.py --zip $Z --cards /tmp/hl --out study/analysis.json --study study && python3 scripts/verify_analysis.py $Z study/refs.json /tmp/hl study/analysis.json) > /tmp/1 2>&1 &
(cp data/value.json study/value.json; python3 scripts/build_value.py --zip $Z --cards /tmp/hl --out study/value.json) > /tmp/2 2>&1 &
wait; cat /tmp/1 /tmp/2
