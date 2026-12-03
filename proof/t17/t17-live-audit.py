"""Print only sanitized proof or partial custody status from exact known journals."""
import hashlib,json,re,sys
from pathlib import Path
p=Path(sys.argv[1]); worker=Path(sys.argv[2]); run,sha,supported,seal_file,plan_file=sys.argv[3:]
roles=[("worker-a","write"),("worker-a","settle"),("worker-b","write"),("worker-b","settle"),("judge-a","judge"),("judge-b","judge")]
light="nvidia/nemotron-3.5-lightning-30b-a3b"
models=[light,light,light,light,"nvidia/nemotron-3-nano-omni-30b-a3b-reasoning","stepfun-ai/step-5-preview"]
def strict(pairs):
 out={}
 for k,v in pairs:
  if k in out:raise ValueError()
  out[k]=v
 return out
def acquire(path):
 if path.is_symlink() or not path.is_file() or path.stat().st_size>8192:raise ValueError()
 return json.loads(path.read_text(encoding="utf-8"),object_pairs_hook=strict)
accepted=False
rows=[]
reserved=0
try:
 seal=acquire(Path(seal_file));plan=acquire(Path(plan_file));binding=plan["binding"]
 assert seal["observed"]["runId"]==run and seal["observed"]["workflowSha"]==sha and binding["run"]==run
 lease=binding["lease"];assert re.fullmatch(r"[a-f0-9]{64}",lease)
 digest=seal["signed"]["payload"]["fixtureManifest"];assert digest=="c3c9c3299977b5f76c387362c057b83523ce1778ce8686b71be19c5457d6ec21"
 wire=seal["signed"]["payload"]["wireDigest"];assert wire=="409e83ea0a5c9b2df7774f1c54f7c3579bb87ade9eeb0ecb8d0de6f86b1c15dc"
 assert hashlib.sha256(json.dumps(plan["expected"],separators=(",",":")).encode()).hexdigest()==wire
 records=sorted(p.glob("*.reserved"))
 assert len(records)<=6 and all(re.fullmatch(r"[a-f0-9]{64}\.[1-6]\.reserved",x.name) for x in records)
 assert len({x.name.split(".")[0] for x in records})<=1
 reserved=len(records)
 for i,f in enumerate(records):
  n=i+1;x=acquire(f);role,phase=roles[i]
  path="a.txt" if i<2 else "b.txt" if i<4 else None
  assert f.name==f"{lease}.{n}.reserved"
  assert x=={"ordinal":n,"role":role,"phase":phase,"model":models[i],"path":path,"fixtureOnly":True}
 files=sorted(p.glob("*.settled"))
 assert len(files)<=reserved
 for i,x in enumerate(files):
  k=i+1
  assert x.name==f"{lease}.{k}.settled"
  y=acquire(x)
  assert set(y)=={"schema","runId","workflowSha","jobId","candidateSha","candidateTree","manifestDigest","wireDigest","lease","ordinal","role","phase","model","receiptIdHash","promptTokens","completionTokens"}
  assert y["schema"]=="asen.t17.real-delegated-turn-receipt/v3" and y["runId"]==run and y["ordinal"]==k and y["model"]==models[i]
  assert y["workflowSha"]==sha and y["jobId"]==seal["observed"]["jobId"] and y["candidateSha"]==binding["sha"] and y["candidateTree"]==binding["tree"] and y["manifestDigest"]==digest and y["wireDigest"]==wire and y["lease"]==lease
  assert (y["role"],y["phase"])==roles[i] and re.fullmatch(r"[a-f0-9]{64}",y["receiptIdHash"])
  assert type(y["promptTokens"]) is int and 0<y["promptTokens"]<=512
  assert type(y["completionTokens"]) is int and 0<y["completionTokens"]<=192
  assert y["receiptIdHash"] not in [r["receiptIdHash"] for r in rows]
  rows.append({j:v for j,v in y.items() if j!="lease"})
 if supported=="1":
  end=acquire(p/"terminal.json"); w=acquire(worker)
  assert end["runId"]==run and end["durablyReserved"]==6 and end["durablySettled"]==6
  assert end["providerAttempts"]==6 and end["providerReceiptComplete"] is True and end["originalT17Admitted"] is False
  assert w["variant"]=="real-delegated-native-pi-private-ipc" and w["head"]=="30836b90f931c679b5c6fc22bc42efd2f2da8691"
  assert w["bridgedCalls"]==6 and w["providerReceiptsRequireHostAudit"] is True
  assert w["originalT17Admitted"] is False and w["accepted"] is False
  assert len(w["roles"])==4
  for x,(role,cycles,calls) in zip(w["roles"],[("worker-a",1,2),("worker-b",1,2),("judge-a",0,1),("judge-b",0,1)]):
   assert x=={"name":role,"realPiProcess":True,"correlatedSelection":True,"toolCycles":cycles,"bridgedCalls":calls}
  assert len(rows)==reserved==6
  accepted=True
except Exception:
 accepted=False
print(json.dumps({"schema":"asen.t17.real-delegated-host-summary/v3","runId":run,"workflowSha":sha,
 "exactFixtureVerified":accepted,"verifiedReceipts":rows,"durablyReservedUpperBound":reserved,
 "providerContactCannotBeInferredFromReservation":True,"billingVerified":False,"accountEntitlementVerified":False,"originalT17Admitted":False,
 "humanConsent":False,"globalFull":False}))
sys.exit(0 if accepted else 1)

