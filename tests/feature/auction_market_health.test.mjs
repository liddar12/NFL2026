/* The real scraper, production join helper and contract validator, offline.
 * No live ESPN request, and no writes to production data. */
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const py = (source) => execFileSync('python3', ['-c', source],
  { cwd: ROOT, encoding: 'utf8' });

test('ESPN auction coverage is season-scoped, finite, positive and unique', () => {
  py(`
from unittest.mock import patch
from scripts.scrape import espn_players as espn
from scripts.scrape.espn import FeedError

def row(i, value):
    return {"player":{"id":i,"fullName":f"Player {i}","defaultPositionId":2,
                      "ownership":{"auctionValueAverage":value}}}
def fetch(values):
    payload=[row(i,v) for i,v in enumerate(values,1)]
    calls=[]
    def page(season,offset):
        calls.append(season)
        return {"players":payload[offset:offset+espn._PAGE]}
    with patch.object(espn,"_kona_market_page",side_effect=page):
        result=espn.fetch_auction_values(2026)
    assert calls and set(calls)=={2026}
    return result

for values in ([0]*125,[3]*99+[0]*26):
    try:fetch(values)
    except espn.AuctionCoverageError:pass
    else:raise AssertionError("invalid coverage passed")
quotes=fetch([0.29]+[12]*119+[None,0,-1,0.001,"",float("nan"),float("inf"),True])
assert len(quotes)==120
assert quotes[-1]["auction_value"]==0.29

def repeated(season,offset):
    return {"players":[row(i,12) for i in range(50)]}
with patch.object(espn,"_kona_market_page",side_effect=repeated):
    try:espn.fetch_auction_values(2026)
    except FeedError:pass
    else:raise AssertionError("duplicate identities counted toward coverage")
`);
});

test('production join and validator distinguish active, absent and unknown budget; reject inconsistent states', () => {
  py(`
import copy,json
from unittest.mock import Mock
from scripts.scrape import adp
from scripts.scrape.espn_players import AuctionCoverageError
from scripts.validate_data import check_auction_board,validate_against_schema,ValidationError

base=[{"name":f"P {i}","gsis_id":f"espn-{i}","position":"RB","adp":i+1,
       "team":None,"auction_value":99} for i in range(125)]
quotes=[{"espn_id":str(i),"name":f"P {i}","position":"RB",
         "auction_value":0.29 if i==0 else 12.5} for i in range(120)]
schema=json.load(open("data/contracts/adp.schema.json"))
def doc(rows,meta):
    return {"updated_utc":"2026-07-01T00:00:00Z","source":"fixture","format":"ppr",
            "league_size":12,"join_rate":1,"players":rows,**meta}
def health(board):
    count=sum(r.get("auction_value") is not None for r in board["players"])
    return {"feeds":{"auction":{"rows":count,
          "status":"ok" if count and board["auction_budget"] is not None else "degraded",
          "note":board.get("auction_reason")}}}
def valid(board):
    validate_against_schema(board,schema,"fixture")
    # Use the exact production writer and cross-check against the separately
    # calculated expected fields. A degraded board never fakes a success.
    feed=adp.auction_feed_record(board["players"],board,"2026-07-01T00:00:00Z",
                                 "2026-06-30T00:00:00Z")
    expected=health(board)["feeds"]["auction"]
    for k in ("rows","status"): assert feed[k]==expected[k]
    assert feed.get("note")==expected["note"]
    if board["auction_status"]=="priced":
        assert feed["last_success_utc"]=="2026-07-01T00:00:00Z" and feed["age_hours"]==0
    else:
        assert feed["last_success_utc"]=="2026-06-30T00:00:00Z" and feed["age_hours"]==24
        never=adp.auction_feed_record(board["players"],board,"2026-07-01T00:00:00Z")
        assert never["last_success_utc"] is None
    check_auction_board(board,{"feeds":{"auction": feed}},2026)
def red(board,status=None,season=2026):
    try:
        validate_against_schema(board,schema,"fixture")
        check_auction_board(board,health(board) if status is None else status,season)
    except ValidationError:return
    raise AssertionError("invalid auction document passed")

orig=copy.deepcopy(base)
source=Mock(return_value=quotes)
rows,meta=adp.attach_auction_market(base,2026,source,budget=200)
source.assert_called_once_with(2026)
assert base==orig
assert all({k:v for k,v in a.items() if k!="auction_value"} ==
           {k:v for k,v in b.items() if k!="auction_value"} for a,b in zip(rows,base))
priced=doc(rows,meta)
valid(priced)
assert meta["auction_status"]=="priced" and meta["auction_budget"]==200
assert meta["auction_join_rate"]==0.96
assert rows[0]["auction_value"]==0.29 and rows[-1]["auction_value"] is None

# A known ESPN ID is authoritative; a same-name price for a different ID
# cannot become its quote. A duplicate ADP identity cannot inflate coverage.
mismatch=copy.deepcopy(base)
mismatch[0]["gsis_id"]="espn-not-present"
mismatch[0]["name"]=quotes[0]["name"]
mismatch_quotes=copy.deepcopy(quotes)
mismatch_quotes[0]["name"]="Unique Exact Name"
mismatch[0]["name"]="Unique Exact Name"
matched,meta=adp.attach_auction_market(mismatch,2026,lambda _:mismatch_quotes,budget=200)
assert meta["auction_status"]=="priced" and matched[0]["auction_value"] is None
assert sum(r.get("auction_value") is not None for r in matched)==119
duplicate=copy.deepcopy(base)
duplicate[1]["gsis_id"]=duplicate[0]["gsis_id"]
rows,meta=adp.attach_auction_market(duplicate,2026,lambda _:quotes,budget=200)
assert meta["auction_reason"]=="ambiguous_join"
assert all("auction_value" not in r for r in rows)
valid(doc(rows,meta))

unknown=doc(*adp.attach_auction_market(base,2026,lambda _:quotes,budget=None))
valid(unknown)
assert unknown["auction_budget"] is None and unknown["auction_reason"]=="budget_unknown"

def coverage_fail(_):raise AuctionCoverageError("private diagnostics")
def source_fail(_):raise RuntimeError("private transport details")
cases=[
    (coverage_fail,"insufficient_source_coverage"),
    (source_fail,"source_error"),
    (lambda _:quotes[:99],"insufficient_source_coverage"),
    (lambda _:[{**r,"espn_id":"other-"+r["espn_id"],"name":"unmatched "+r["name"]} for r in quotes],"insufficient_join_coverage"),
    (lambda _:[{**quotes[0],"auction_value":float("inf")},*quotes[1:]],"source_error"),
]
for fetch,reason in cases:
    rows,meta=adp.attach_auction_market(base,2026,fetch,budget=200)
    empty=doc(rows,meta)
    valid(empty)
    assert meta["auction_status"]=="unavailable" and meta["auction_reason"]==reason
    assert all("auction_value" not in r for r in rows), "old/made-up price leaked"
    assert all(meta[k] is None for k in ("auction_source","auction_budget","auction_join_rate"))
    assert base==orig and "private" not in repr(meta)

for key,value in (("auction_source",None),("auction_join_rate",0.5),
                  ("auction_budget",0),("auction_status","unavailable"),
                  ("auction_reason","budget_unknown"),("auction_season",2025)):
    bad=copy.deepcopy(priced);bad[key]=value;red(bad)
bad=copy.deepcopy(priced)
for r in bad["players"][99:]:r.pop("auction_value",None)
bad["auction_join_rate"]=round(99/125,3)
red(bad) # partial positive coverage is not unavailable
for value in (0,-1,float("nan"),float("inf"),True,"", "12"):
    bad=copy.deepcopy(priced);bad["players"][0]["auction_value"]=value;red(bad)
bad=copy.deepcopy(empty);bad["auction_budget"]=200;red(bad)
bad=copy.deepcopy(empty);bad["players"][0]["auction_value"]=10;red(bad)
red(priced,{"feeds":{"auction":{"rows":0,"status":"ok"}}})
red(empty,{"feeds":{"auction":{"rows":0,"status":"ok"}}})
red(unknown,{"feeds":{"auction":{"rows":120,"status":"ok"}}})
red(priced,{"feeds":{}})
bad=copy.deepcopy(priced);del bad["auction_reason"];red(bad)
bad=copy.deepcopy(unknown);del bad["auction_budget"];red(bad,health(unknown))
bad=copy.deepcopy(priced);bad["players"][1]["gsis_id"]=bad["players"][0]["gsis_id"];red(bad)
bad=copy.deepcopy(priced);bad["players"][1]["gsis_id"]=None;red(bad)
bad=copy.deepcopy(priced)
for k in ("auction_status","auction_reason","auction_season"):del bad[k]
red(bad,health(priced))
# The existing committed pre-status board must remain valid independently of
# whether this season's live market is currently priced.
check_auction_board(json.load(open("data/adp.json")))
`);
});
