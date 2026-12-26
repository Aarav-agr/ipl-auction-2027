#!/usr/bin/env python3
"""Builds database.rules.json, the Firebase Realtime Database rules.

Run:  python3 scripts/build_rules.py
Then paste database.rules.json into Firebase console > Realtime Database > Rules > Publish.

How the rules keep the league fair (all checked by Firebase's servers, not the phones):
- Everyone signs in automatically and invisibly (Firebase anonymous sign-in).
  members/<uid> says which team a device plays for. A device can only join a team by
  knowing that team's secret key (secret/<team>), which only that team and the host can read.
- Only the host can run host actions (start, pause, undo, settings, approve swaps...).
- A team can only bid for itself, above the current bid, within its purse, on the player
  that is up, and only before the lot's end time by the server's clock.
- Anyone in the league can close a lot, but only after its end time, and only by
  selling to the top bidder at the top bid (or unsold) and moving to the next player.
- Captains, chat and match picks are stamped with the server's time, not the phone's.
- Match picks lock at the start time and nobody else's picks can be read until the
  day after the match.
- Names, chat, colours, badges and ids have strict formats and length limits.
- Chat holds text, a built-in sticker id or a GIPHY id: never a link or HTML.
"""
import json
import os

R = "root.child('rooms/'+$c)"
DS = R + ".child('state')"
SET = R + ".child('meta/settings')"
ME = R + ".child('members/'+auth.uid+'/t').val()"
MEMBER = f"(auth != null && {R}.child('members/'+auth.uid+'/t').exists())"
HOST = f"({MEMBER} && {ME} == {R}.child('meta/hostTid').val())"
LOBBY = f"(!{DS}.child('phase').exists() || {DS}.child('phase').val() == 'lobby')"
NOW_OK = "newData.child('at').val() == now"
# a time a phone worked out with the server's clock offset: within a minute of the server's time
def near_now(x):
    return f"({x} <= now + 5000 && {x} >= now - 60000)"

def up(k):
    """newData of the state node, from k levels below it."""
    return "newData" + ".parent()" * k

def close(k):
    """The write closes the current lot correctly (any league member, after the end time)."""
    N = up(k)
    Dc = DS + ".child('cur')"
    P = Dc + ".child('pid').val()"
    B = Dc + ".child('bidder').val()"
    bid = Dc + ".child('bid').val()"
    sq = SET + ".child('squadSize').val()"
    nb = f"{N}.child('n').child({B}).val()"
    sold_ok = (
        f"({Dc}.child('bidder').exists()"
        f" && {N}.child('sold').child({P}).child('t').val() == {B}"
        f" && {N}.child('sold').child({P}).child('p').val() == {bid}"
        f" && {N}.child('purse').child({B}).val() == {DS}.child('purse').child({B}).val() - {bid}"
        f" && {nb} == {DS}.child('n').child({B}).val() + 1"
        f" && (({DS}.child('os').child({P}).exists() && {N}.child('on').child({B}).val() == {DS}.child('on').child({B}).val() + 1)"
        f"     || (!{DS}.child('os').child({P}).exists() && {N}.child('on').child({B}).val() == {DS}.child('on').child({B}).val()))"
        f" && (({nb} == {sq} && {N}.child('full').val() == {DS}.child('full').val() + 1)"
        f"     || ({nb} != {sq} && {N}.child('full').val() == {DS}.child('full').val()))"
        f" && {N}.child('lastSold/0').val() == {P}"
        f" && {N}.child('lastSold/1').val() == {DS}.child('lastSold/0').val()"
        f" && {N}.child('lastSold/2').val() == {DS}.child('lastSold/1').val()"
        f" && {N}.child('lastSold/3').val() == {DS}.child('lastSold/2').val()"
        f" && !{N}.child('lastSold/4').exists())"
    )
    unsold_ok = (
        f"(!{Dc}.child('bidder').exists()"
        f" && {N}.child('unsold').child({P}).val() == 1"
        f" && {N}.child('full').val() == {DS}.child('full').val()"
        f" && {N}.child('lastSold/0').val() == {DS}.child('lastSold/0').val()"
        f" && {N}.child('lastSold/1').val() == {DS}.child('lastSold/1').val()"
        f" && {N}.child('lastSold/2').val() == {DS}.child('lastSold/2').val()"
        f" && {N}.child('lastSold/3').val() == {DS}.child('lastSold/3').val())"
    )
    return (
        f"({MEMBER} && {DS}.child('phase').val() == 'live' && {Dc}.child('pid').exists()"
        f" && {Dc}.child('paused').val() != true && now > {Dc}.child('endsAt').val()"
        f" && {SET}.child('mode').val() == 'app'"
        f" && {N}.child('cur/pid').val() != {P}"
        f" && {N}.child('idx').val() == {DS}.child('idx').val() + 1"
        f" && {N}.child('seq').val() == {DS}.child('seq').val() + 1"
        f" && ({sold_ok} || {unsold_ok}))"
    )

def exhausted():
    return f"!{DS}.child('queue').child(({DS}.child('idx').val() + 1) + '').exists()"

def bid():
    """newData is state/cur: a bid by this device's team."""
    Dc = DS + ".child('cur')"
    nb = "newData.child('bid').val()"
    db_ = Dc + ".child('bid').val()"
    step = SET + ".child('step').val()"
    T = f"{SET}.child('timer').val() * 1000"
    nE = "newData.child('endsAt').val()"
    dE = Dc + ".child('endsAt').val()"
    n_me = f"{DS}.child('n').child({ME}).val()"
    sq = SET + ".child('squadSize').val()"
    minbid = (
        f"((!{Dc}.child('bidder').exists() && {nb} >= {Dc}.child('base').val())"
        f" || ({Dc}.child('bidder').exists() && (({step} > 0 && {nb} >= {db_} + {step})"
        f"   || ({step} == 0 && (({db_} < 100 && {nb} >= {db_} + 5) || ({db_} >= 100 && {db_} < 200 && {nb} >= {db_} + 10)"
        f"   || ({db_} >= 200 && {db_} < 500 && {nb} >= {db_} + 20) || ({db_} >= 500 && {nb} >= {db_} + 25))))))"
    )
    # A team may spend its whole purse, even with places still empty.
    maxbid = f"({n_me} < {sq} && {nb} <= {DS}.child('purse').child({ME}).val())"
    ovs = (f"(!{DS}.child('os').child({Dc}.child('pid').val()).exists() || {SET}.child('overseasMax').val() == 0"
           f" || {DS}.child('on').child({ME}).val() < {SET}.child('overseasMax').val())")
    ends = f"({nE} >= {dE} && {nE} >= now + {T} - 2000 && ({nE} == {dE} || {nE} <= now + {T} + 2000))"
    return (
        f"({MEMBER} && {DS}.child('phase').val() == 'live' && {SET}.child('mode').val() == 'app'"
        f" && {Dc}.child('pid').exists() && newData.child('pid').val() == {Dc}.child('pid').val()"
        f" && newData.child('base').val() == {Dc}.child('base').val()"
        f" && {Dc}.child('paused').val() != true && newData.child('paused').val() != true"
        f" && newData.child('left').val() == {Dc}.child('left').val()"
        f" && now <= {dE} && newData.child('bidder').val() == {ME} && {Dc}.child('bidder').val() != {ME}"
        f" && {minbid} && {maxbid} && {ovs} && {ends})"
    )

def newlot():
    """newData is state/cur after closing a lot: the next player in the queue, or none."""
    N = up(1)
    T = f"{SET}.child('timer').val() * 1000"
    return (
        f"({close(1)} && ((!newData.exists() && ({N}.child('phase').val() == 'nominate' || {N}.child('phase').val() == 'done'))"
        f" || ({N}.child('phase').val() == 'live' && newData.child('pid').val() == {N}.child('queue').child({N}.child('idx').val() + '').val()"
        f"   && newData.child('bid').val() == 0 && !newData.child('bidder').exists() && !newData.child('left').exists()"
        f"   && newData.child('base').val() == {N}.child('bases').child(newData.child('pid').val() + '').val()"
        f"   && newData.child('paused').val() != true"
        f"   && newData.child('endsAt').val() >= now + {T} && newData.child('endsAt').val() <= now + {T} + 6000)))"
    )

def trade_of(field_node):
    """The trade a sold/moves entry points to, in the new data and the old data."""
    return field_node

TR_N = lambda k, tr: f"{up(k)}.child('trades').child({tr})"
TR_D = lambda tr: f"{DS}.child('trades').child({tr})"

def in_list(node, pid):
    return "(" + " || ".join(f"{node}.child('{i}').val() == {pid}" for i in range(5)) + ")"

def trade_move_sold():
    """state/sold/$pid: the player moves in a trade the other team is accepting now."""
    tr = "newData.child('tr').val()"
    TN, TD = TR_N(2, tr), TR_D(tr)
    keep = " && ".join(f"newData.child('{f}').val() == data.child('{f}').val()" for f in ['p', 'at', 'r', 'repl', 'outOf', 'outAt'])
    return (
        f"({MEMBER} && data.exists() && newData.child('tr').isString() && {keep}"
        f" && {TD}.child('status').val() == 'open' && {TN}.child('status').val() == 'done' && {TN}.child('to').val() == {ME}"
        f" && ((data.child('t').val() == {TN}.child('from').val() && newData.child('t').val() == {TN}.child('to').val() && {in_list(TN + '.child(\'give\')', '$pid')})"
        f"  || (data.child('t').val() == {TN}.child('to').val() && newData.child('t').val() == {TN}.child('from').val() && {in_list(TN + '.child(\'get\')', '$pid')})))"
    )

def trade_move_log():
    """state/moves/$id: log line for a player moved in that trade."""
    tr = "newData.child('tr').val()"
    TN, TD = TR_N(2, tr), TR_D(tr)
    pid = "newData.child('pid').val()"
    return (
        f"({MEMBER} && !data.exists() && newData.child('tr').isString() && {near_now(chr(110)+'ewData.child(\'at\').val()')}"
        f" && {TD}.child('status').val() == 'open' && {TN}.child('status').val() == 'done' && {TN}.child('to').val() == {ME}"
        f" && ((newData.child('from').val() == {TN}.child('from').val() && newData.child('to').val() == {TN}.child('to').val() && {in_list(TN + '.child(\'give\')', pid)})"
        f"  || (newData.child('from').val() == {TN}.child('to').val() && newData.child('to').val() == {TN}.child('from').val() && {in_list(TN + '.child(\'get\')', pid)})))"
    )

def trade_write():
    """state/trades/$id: offer, cancel, decline, accept."""
    N = up(2)
    same = " && ".join([f"newData.child('{f}').val() == data.child('{f}').val()" for f in ['from', 'to', 'at']]
                       + [f"newData.child('{s}/{i}').val() == data.child('{s}/{i}').val()" for s in ['give', 'get'] for i in range(6)])
    moved = " && ".join(
        [f"(!data.child('give/{i}').exists() || {N}.child('sold').child(data.child('give/{i}').val()).child('t').val() == data.child('to').val())" for i in range(5)]
        + [f"(!data.child('get/{i}').exists() || {N}.child('sold').child(data.child('get/{i}').val()).child('t').val() == data.child('from').val())" for i in range(5)])
    create = (
        f"(!data.exists() && {DS}.child('phase').val() == 'done' && {SET}.child('trades').val() != false"
        f" && newData.child('from').val() == {ME} && newData.child('to').val() != {ME}"
        f" && {R}.child('teams').child(newData.child('to').val()).exists()"
        f" && newData.child('status').val() == 'open' && {near_now(chr(110)+'ewData.child(\'at\').val()')}"
        f" && newData.child('give/0').exists() && newData.child('get/0').exists() && !newData.child('give/5').exists() && !newData.child('get/5').exists())"
    )
    change = (
        f"(data.exists() && newData.exists() && data.child('status').val() == 'open' && {same}"
        f" && ((newData.child('status').val() == 'cancelled' && data.child('from').val() == {ME})"
        f"  || (newData.child('status').val() == 'declined' && data.child('to').val() == {ME})"
        f"  || (newData.child('status').val() == 'done' && data.child('to').val() == {ME} && {moved})))"
    )
    return f"({MEMBER} && ({create} || {change}))"

def injury_write():
    keep = " && ".join(f"newData.child('{f}').val() == data.child('{f}').val()" for f in ['tid', 'out', 'in', 'note', 'at'])
    create = (
        f"(!data.exists() && {DS}.child('phase').val() == 'done' && {SET}.child('injuries').val() != false"
        f" && newData.child('tid').val() == {ME} && newData.child('status').val() == 'open' && {near_now(chr(110)+'ewData.child(\'at\').val()')})"
    )
    cancel = (f"(data.exists() && data.child('tid').val() == {ME} && data.child('status').val() == 'open'"
              f" && newData.child('status').val() == 'cancelled' && {keep})")
    return f"({MEMBER} && ({create} || {cancel}))"

PID = "/^[a-z0-9_-]{1,40}$/"
TID = "/^t[a-z0-9]{3,10}$/"
KEY = "/^[A-Za-z0-9_-]{1,40}$/"
def s(maxlen, minlen=1):
    return f"newData.isString() && newData.val().length >= {minlen} && newData.val().length <= {maxlen}"
NUM = "newData.isNumber()"
BOOL = "newData.isBoolean()"
def numr(lo, hi):
    return f"newData.isNumber() && newData.val() >= {lo} && newData.val() <= {hi}"
NO = {".validate": "false"}

settings = {
    ".validate": "newData.hasChildren(['purse', 'squadSize', 'timer', 'overseasMax', 'mode', 'step'])",
    "purse": {".validate": numr(1000, 50000)},
    "squadSize": {".validate": numr(5, 40)},
    "timer": {".validate": numr(5, 60)},
    "overseasMax": {".validate": numr(0, 40)},
    "mode": {".validate": "newData.val() == 'app' || newData.val() == 'verbal'"},
    "step": {".validate": "newData.val() == 0 || newData.val() == 5 || newData.val() == 10 || newData.val() == 25 || newData.val() == 50"},
    "bestN": {".validate": numr(0, 40)}, "topN": {".validate": numr(1, 40)},
    "order": {".validate": "newData.val().matches(/^(sets|random|marquee|role|team)$/)"},
    "cX": {".validate": numr(1, 5)}, "vcX": {".validate": numr(1, 5)}, "predPts": {".validate": numr(0, 200)},
    "minRole": {"$r": {".validate": "$r.matches(/^(WK|BAT|AR|BOWL)$/) && " + numr(0, 15)}},
    "showNext": {".validate": BOOL}, "trades": {".validate": BOOL}, "injuries": {".validate": BOOL}, "injTopOnly": {".validate": BOOL},
    "$other": NO,
}

state = {
    ".read": "auth != null",
    ".write": HOST,
    "phase": {
        ".write": f"{close(1)} && ((newData.val() == 'nominate' && {exhausted()}) || (newData.val() == 'done' && ({exhausted()} || {up(1)}.child('full').val() == {DS}.child('nt').val())))",
        ".validate": "newData.val().matches(/^(lobby|live|nominate|done)$/)",
    },
    "cur": {
        ".write": f"{bid()} || {newlot()}",
        ".validate": "newData.hasChildren(['pid', 'endsAt']) && newData.child('pid').val().matches(" + PID + ")",
        "pid": {".validate": "newData.isString()"}, "base": {".validate": NUM}, "bid": {".validate": NUM},
        "bidder": {".validate": f"newData.val().matches({TID})"}, "endsAt": {".validate": NUM},
        "paused": {".validate": BOOL}, "left": {".validate": NUM}, "$other": NO,
    },
    "idx": {".write": close(1), ".validate": NUM},
    "seq": {".write": close(1), ".validate": NUM},
    "full": {".write": close(1), ".validate": NUM},
    "nt": {".validate": NUM}, "round": {".validate": NUM},
    "lastSold": {".write": close(1), "$i": {".validate": f"$i.matches(/^[0-3]$/) && newData.val().matches({PID})"}},
    "queue": {"$i": {".validate": f"newData.val().matches({PID})"}},
    "bases": {"$pid": {".validate": f"$pid.matches({PID}) && " + NUM}},
    "os": {"$pid": {".validate": f"$pid.matches({PID}) && newData.val() == 1"}},
    "sold": {"$pid": {
        ".write": f"({close(2)} && $pid == {DS}.child('cur/pid').val() && !data.exists() && {near_now(chr(110)+'ewData.child(\'at\').val()')}"
                  f" && newData.child('r').val() == {DS}.child('round').val()) || {trade_move_sold()}",
        ".validate": f"$pid.matches({PID}) && newData.hasChildren(['t', 'p'])",
        "t": {".validate": "newData.val().matches(/^(t[a-z0-9]{3,10}|_out)$/)"},
        "p": {".validate": NUM}, "at": {".validate": NUM}, "r": {".validate": NUM}, "repl": {".validate": NUM},
        "outOf": {".validate": f"newData.val().matches({TID})"}, "outAt": {".validate": NUM},
        "tr": {".validate": f"newData.val().matches({KEY})"}, "$other": NO,
    }},
    "unsold": {"$pid": {
        ".write": f"{close(2)} && $pid == {DS}.child('cur/pid').val() && !data.exists()",
        ".validate": f"$pid.matches({PID}) && newData.val() == 1",
    }},
    "purse": {"$tid": {".write": f"{close(2)} && $tid == {DS}.child('cur/bidder').val()", ".validate": f"$tid.matches({TID}) && " + NUM}},
    "n": {"$tid": {".write": f"{close(2)} && $tid == {DS}.child('cur/bidder').val()", ".validate": f"$tid.matches({TID}) && " + NUM}},
    "on": {"$tid": {".write": f"{close(2)} && $tid == {DS}.child('cur/bidder').val()", ".validate": f"$tid.matches({TID}) && " + NUM}},
    "noms": {"$pid": {
        ".validate": f"$pid.matches({PID})",
        "$tid": {
            ".write": f"{MEMBER} && $tid == {ME} && {DS}.child('phase').val() == 'nominate' && {DS}.child('unsold').child($pid).exists()",
            ".validate": f"$tid.matches({TID}) && newData.val() == 1",
        },
    }},
    "trades": {"$id": {
        ".write": trade_write(),
        ".validate": f"$id.matches({KEY}) && newData.hasChildren(['from', 'to', 'give', 'get', 'status', 'at'])",
        "from": {".validate": f"newData.val().matches({TID})"}, "to": {".validate": f"newData.val().matches({TID})"},
        "give": {"$i": {".validate": f"$i.matches(/^[0-4]$/) && newData.val().matches({PID})"}},
        "get": {"$i": {".validate": f"$i.matches(/^[0-4]$/) && newData.val().matches({PID})"}},
        "status": {".validate": "newData.val().matches(/^(open|done|declined|cancelled)$/)"},
        "at": {".validate": NUM}, "doneAt": {".validate": NUM}, "$other": NO,
    }},
    "moves": {"$id": {
        ".write": trade_move_log(),
        ".validate": f"$id.matches({KEY}) && newData.hasChildren(['pid', 'to', 'at'])",
        "pid": {".validate": f"newData.val().matches({PID})"},
        "from": {".validate": f"newData.val().matches({TID})"}, "to": {".validate": "newData.val().matches(/^(t[a-z0-9]{3,10}|_out)$/)"},
        "at": {".validate": NUM}, "tr": {".validate": f"newData.val().matches({KEY})"}, "$other": NO,
    }},
    "injuries": {"$id": {
        ".write": injury_write(),
        ".validate": f"$id.matches({KEY}) && newData.hasChildren(['tid', 'out', 'in', 'status', 'at'])",
        "tid": {".validate": f"newData.val().matches({TID})"},
        "out": {".validate": f"newData.val().matches({PID})"}, "in": {".validate": f"newData.val().matches({PID})"},
        "note": {".validate": s(80, 0)}, "at": {".validate": NUM}, "doneAt": {".validate": NUM}, "price": {".validate": NUM},
        "status": {".validate": "newData.val().matches(/^(open|done|declined|cancelled)$/)"}, "$other": NO,
    }},
    "$other": NO,
}

NEW_MEMBER = "newData.parent().parent().child('members/'+auth.uid+'/t').val() == $tid"
FX = R + ".child('fixtures').child($fid)"
pick_ok = (f"{ME} == $tid && now < {FX}.child('start').val() && {NOW_OK}"
           f" && (newData.child('w').val() == {FX}.child('a').val() || newData.child('w').val() == {FX}.child('b').val())")
PICK = {".validate": "newData.hasChildren(['w', 'at'])", "w": {".validate": s(5)}, "at": {".validate": NUM}, "$other": NO}

room = {
    "meta": {
        ".read": "auth != null",
        ".write": f"(auth != null && !data.exists() && newData.child('hostTid').val() == newData.parent().child('members/'+auth.uid+'/t').val()) || {HOST}",
        ".validate": "newData.hasChildren(['name', 'hostTid', 'settings'])",
        "name": {".validate": s(30)}, "hostTid": {".validate": f"newData.val().matches({TID})"},
        "created": {".validate": NUM}, "settings": settings,
        # The league's GIPHY key, set by the host. Letters and digits only.
        "gif": {".validate": "newData.isString() && newData.val().matches(/^[A-Za-z0-9]{16,64}$/)"},
        "$other": NO,
    },
    "teams": {
        ".read": "auth != null",
        "$tid": {
            ".write": f"({LOBBY} && !data.exists() && auth != null && ({NEW_MEMBER} || {HOST})) || ({LOBBY} && data.exists() && !newData.exists() && {HOST})",
            ".validate": f"$tid.matches({TID}) && newData.hasChildren(['name', 'color', 'emoji', 'joined'])",
            "name": {".validate": s(24)},
            "color": {".write": f"{ME} == $tid", ".validate": "newData.isString() && newData.val().matches(/^#[0-9a-fA-F]{6}$/)"},
            "emoji": {".write": f"{ME} == $tid", ".validate": "newData.isString() && newData.val().length <= 8 && newData.val().matches(/^[^<>\"'&;:=(){}\\\\/`]+$/)"},
            "joined": {".validate": NUM}, "$other": NO,
        },
    },
    "secret": {"$tid": {
        ".read": f"{ME} == $tid || {HOST}",
        ".write": f"(!data.exists() && newData.parent().parent().child('teams').child($tid).exists() && !{R}.child('teams').child($tid).exists() && ({NEW_MEMBER} || {HOST})) || ({HOST} && !newData.exists())",
        ".validate": "newData.isString() && newData.val().matches(/^[a-z0-9]{10}$/)",
    }},
    "members": {"$uid": {
        ".read": "auth != null && auth.uid == $uid",
        ".write": "auth != null && auth.uid == $uid",
        ".validate": "newData.hasChildren(['t', 'k']) && newData.parent().parent().child('teams').child(newData.child('t').val()).exists()"
                     " && newData.parent().parent().child('secret').child(newData.child('t').val()).val() == newData.child('k').val()",
        "t": {".validate": f"newData.val().matches({TID})"}, "k": {".validate": "newData.isString()"}, "$other": NO,
    }},
    "state": state,
    "chat": {
        ".read": "auth != null",
        "$k": {
            ".write": (f"(!data.exists() && {MEMBER} && newData.child('t').val() == {ME} && {NOW_OK}"
                       f" && newData.parent().parent().child('lastChat').child({ME}).val() == now"
                       f" && (!{R}.child('lastChat').child({ME}).exists() || {R}.child('lastChat').child({ME}).val() < now - 700))"
                       f" || (data.exists() && !newData.exists() && ({HOST} || data.child('t').val() == {ME}))"),
            # Exactly one of: text (m), a GIPHY id (g) or a built-in sticker id (s). Never a link or HTML.
            ".validate": (f"$k.matches({KEY}) && newData.hasChildren(['t', 'at'])"
                          " && ((newData.hasChild('m') && !newData.hasChild('g') && !newData.hasChild('s'))"
                          " || (!newData.hasChild('m') && newData.hasChild('g') && !newData.hasChild('s'))"
                          " || (!newData.hasChild('m') && !newData.hasChild('g') && newData.hasChild('s')))"),
            "t": {".validate": f"newData.val().matches({TID})"}, "m": {".validate": s(300)}, "at": {".validate": NUM},
            "g": {".validate": "newData.isString() && newData.val().matches(/^[A-Za-z0-9]{5,40}$/)"},
            "s": {".validate": "newData.isString() && newData.val().matches(/^[a-z0-9]{2,16}$/)"},
            "$other": NO,
        },
    },
    "lastChat": {"$tid": {".write": f"{ME} == $tid", ".validate": "newData.val() == now"}},
    # Which teams have the site open now: one entry per open page, cleared when it disconnects.
    "online": {
        ".read": "auth != null",
        "$k": {
            ".write": f"auth != null && $k.beginsWith(auth.uid + '-') && (!newData.exists() || newData.val() == {ME})",
            ".validate": "$k.length <= 80 && newData.isString()",
        },
    },
    "caps": {
        ".read": "auth != null",
        "$tid": {"$k": {
            ".write": f"{ME} == $tid && !data.exists()",
            ".validate": f"$k.matches({KEY}) && newData.hasChild('at') && " + NOW_OK,
            "c": {".validate": f"newData.val().matches({PID})"}, "vc": {".validate": f"newData.val().matches({PID})"},
            "at": {".validate": NUM}, "$other": NO,
        }},
    },
    "removed": {
        ".read": "auth != null",
        "$pid": {".write": f"{HOST} && {LOBBY}", ".validate": f"$pid.matches({PID}) && newData.val() == true"},
    },
    "fixtures": {
        ".read": "auth != null",
        "$fid": {
            ".write": f"{HOST} && ((!data.exists() && newData.child('start').val() > now) || !newData.exists())",
            ".validate": (f"$fid.matches({KEY}) && newData.hasChildren(['date', 'a', 'b', 'start', 'rev'])"
                          " && newData.child('rev').val() > newData.child('start').val() && newData.child('rev').val() <= newData.child('start').val() + 172800000"),
            "date": {".validate": "newData.val().matches(/^\\d{4}-\\d{2}-\\d{2}$/)"},
            "time": {".validate": "newData.val().matches(/^\\d{2}:\\d{2}$/)"},
            "a": {".validate": "newData.val().matches(/^[A-Z]{2,5}$/)"}, "b": {".validate": "newData.val().matches(/^[A-Z]{2,5}$/)"},
            "start": {".validate": NUM}, "rev": {".validate": NUM}, "$other": NO,
        },
    },
    # Everyone's picks: readable only from the day after the match.
    "preds": {"$fid": {
        ".read": f"auth != null && now >= {FX}.child('rev').val()",
        ".write": f"{HOST} && !newData.exists()",
        "$tid": dict({".write": f"({pick_ok}) || ({HOST} && !newData.exists())"}, **PICK),
    }},
    # A copy of a team's own picks, so it can see them before the reveal.
    "predsMine": {"$tid": {
        ".read": f"{ME} == $tid",
        "$fid": dict({".write": f"({pick_ok}) || ({HOST} && !newData.exists())"}, **PICK),
    }},
    "$other": NO,
}

# Nothing is stored under "ruleset". Being allowed to read it tells the site which rules are live.
rules = {"rules": {".read": False, ".write": False, "ruleset": {"wholePurse": {".read": "auth != null"}}, "rooms": {"$c": dict({".validate": "$c.matches(/^[A-Z0-9]{5}$/)"}, **room)}}}

out = os.path.join(os.path.dirname(__file__), '..', 'database.rules.json')
with open(out, 'w') as f:
    json.dump(rules, f, indent=1, ensure_ascii=False)
    f.write('\n')
print('wrote', os.path.normpath(out), os.path.getsize(out), 'bytes')
