python3 scripts/build_value.py --zip /tmp/cs/all.zip --cards /tmp/hl --out study/value.json --study study/value_study.json > /tmp/1 2>&1 &
CARDS_PARTIAL=1 python3 scripts/build_value.py --zip /tmp/cs/all.zip --cards /tmp/hl --out study/value_partial.json --study study/value_pstudy.json > /tmp/2 2>&1 &
wait; cat /tmp/1 /tmp/2
