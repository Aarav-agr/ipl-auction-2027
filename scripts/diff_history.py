import json,sys
a,b=(json.load(open(x))["history"] for x in sys.argv[1:3])
for y in ("2025","2026"):
    print(y, len(a[y]), len(b[y]))
    for p in sorted(set(a[y])|set(b[y])):
        o,n=a[y].get(p),b[y].get(p)
        if o!=n:
            f=lambda h: h and {k:h.get(k,0) for k in ("m","pts","r","w","ct")}
            print("  ",p,"OLD",f(o),"NEW",f(n))
