(python3 hl/link.py > /tmp/1 2>&1) & (python3 hl/fake.py > /tmp/2 2>&1) &
(python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --cards /tmp/hl --out study/analysis.json --study study && python3 scripts/verify_analysis.py /tmp/cs/all.zip study/refs.json /tmp/hl study/analysis.json) > /tmp/3 2>&1 &
(mkdir -p /tmp/p; CARDS_PARTIAL=1 python3 scripts/build_analysis.py --zip /tmp/cs/all.zip --cards /tmp/hl --out study/partial.json --study /tmp/p && python3 scripts/verify_analysis.py /tmp/cs/all.zip /tmp/p/refs.json /tmp/hl study/partial.json) > /tmp/4 2>&1 &
python3 hl/gaps.py > /tmp/5 2>&1; wait
for i in 3 4 5 2; do echo "== $i"; cat /tmp/$i; done
# retest
# again
