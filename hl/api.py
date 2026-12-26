"""Highlightly client: keeps every answer on disk, never prints the key, stops before the daily limit."""
import os, json, hashlib, time, urllib.request, urllib.parse, urllib.error
BASE = "https://cricket.highlightly.net"
DIR = os.environ.get("HL_DIR", "/tmp/hl"); os.makedirs(DIR, exist_ok=True)
left = None; used = 0
MAX = int(os.environ.get("HL_MAX", "90")); KEEP = 6
class Stop(Exception): pass
def get(path, fresh=False, **q):
    global left, used
    url = BASE + path + ("?" + urllib.parse.urlencode(sorted(q.items())) if q else "")
    f = os.path.join(DIR, hashlib.sha1(url.encode()).hexdigest() + ".json")
    if os.path.exists(f) and not fresh:
        return json.load(open(f))
    if used >= MAX or (left is not None and left <= KEEP): raise Stop("daily limit reached")
    key = os.environ.get("HIGHLIGHTLY_KEY", "").strip()
    if not key: raise Stop("the secret HIGHLIGHTLY_KEY is missing or empty")
    r = urllib.request.Request(url, headers={"x-rapidapi-key": key, "User-Agent": "ipl-friends-league", "Accept": "application/json"})
    used += 1
    try:
        with urllib.request.urlopen(r, timeout=40) as x:
            body = json.load(x); h = x.headers
    except urllib.error.HTTPError as e:
        msg = e.read(300).decode("utf-8", "replace").replace(key, "***")
        raise Stop(f"HTTP {e.code} on {path}: {msg}") from None
    except Exception as e:
        raise Stop(f"{type(e).__name__} on {path}") from None
    if h.get("x-ratelimit-requests-remaining"): left = int(h["x-ratelimit-requests-remaining"])
    json.dump(body, open(f, "w")); time.sleep(.3)
    return body
