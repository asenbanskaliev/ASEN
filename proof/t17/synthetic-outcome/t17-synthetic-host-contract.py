"""Review-only T17 receipt contract. Pure classification, never authorizes or invokes a process."""
from copy import deepcopy
from hashlib import sha256
import json
import re
import sys
import unittest

ROLES = ("worker-a", "worker-a", "worker-b", "worker-b", "judge-a", "judge-b")
H40 = r"[0-9a-f]{40}"
H64 = r"[0-9a-f]{64}"
IDS = {"ref", "workflow", "subject", "tree", "policy", "run", "job", "attempt", "lease"}
SENDER = {"pid", "boot", "start", "namespace"}

def need(ok):
    if not ok:
        raise ValueError("synthetic contract refused")

def shape(o, keys):
    need(type(o) is dict and set(o) == set(keys))

def big_int(value):
    need(type(value) is int and 0 < value < 2**63)

def hex_id(value, pattern):
    need(type(value) is str and re.fullmatch(pattern, value))

def text_id(value, pattern):
    need(type(value) is str and re.fullmatch(pattern, value))

def compact(value):
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    need(len(encoded) <= 8192)
    return encoded

def digest(value):
    return sha256(compact(value)).hexdigest()

def validate_id(identity):
    shape(identity, IDS)
    text_id(identity["ref"], r"refs/heads/proof/[a-z0-9-]{1,64}")
    for key in ("workflow", "subject", "tree"):
        hex_id(identity[key], H40)
    for key in ("policy", "lease"):
        hex_id(identity[key], H64)
    for key in ("run", "job", "attempt"):
        big_int(identity[key])
    need(identity["attempt"] == 1)

def validate_sender(sender):
    shape(sender, SENDER)
    for key in ("pid", "start", "namespace"):
        big_int(sender[key])
    hex_id(sender["boot"], H64)

def validate_arm(identity, arm, readback):
    shape(arm, {"identity", "stage", "sequence", "acl"})
    shape(readback, {"identity", "artifact", "digest", "sequence", "acl"})
    validate_id(arm["identity"])
    validate_id(readback["identity"])
    need(arm["identity"] == readback["identity"] == identity)
    need(arm["stage"] == "pre-descriptor")
    need(arm["acl"] == readback["acl"] == "owner-only")
    need(readback["digest"] == digest(arm))
    for value in (arm["sequence"], readback["sequence"], readback["artifact"]):
        big_int(value)
    need(arm["sequence"] < readback["sequence"])

def read_prefix(identity, sender, receipts):
    need(type(receipts) is list and len(receipts) <= len(ROLES))
    seen = set()
    for i, receipt in enumerate(receipts):
        shape(receipt, {"identity", "sender", "ordinal", "role", "recordHash"})
        validate_id(receipt["identity"])
        validate_sender(receipt["sender"])
        need(receipt["identity"] == identity and receipt["sender"] == sender)
        need(type(receipt["ordinal"]) is int and receipt["ordinal"] == i + 1 and receipt["role"] == ROLES[i])
        hex_id(receipt["recordHash"], H64)
        need(receipt["recordHash"] not in seen)
        seen.add(receipt["recordHash"])
    return len(receipts)

def classify(identity, sender, arm, readback, receipts, closure, snapshot, terminal):
    """Treat all observations as synthetic. None of these returns can grant authority."""
    result = {"scope": "synthetic-only", "realAdmission": False, "providerCalled": False,
              "preHandoffEvidence": False, "status": "unknown", "lower": 0, "upper": None}
    try:
        validate_id(identity)
        validate_sender(sender)
        validate_arm(identity, arm, readback)
        result["preHandoffEvidence"] = True
        result["lower"] = read_prefix(identity, sender, receipts)
        for obj, keys in (
            (closure, {"identity", "sender", "armDigest", "readbackDigest", "descriptorSequence", "closedSequence", "closed", "phase"}),
            (snapshot, {"identity", "sender", "closureDigest", "receiptDigest", "sequence"}),
            (terminal, {"identity", "sender", "snapshotDigest", "sequence", "complete"}),
        ):
            shape(obj, keys)
            validate_id(obj["identity"])
            validate_sender(obj["sender"])
            need(obj["identity"] == identity and obj["sender"] == sender)
        need(closure["armDigest"] == digest(arm) and closure["readbackDigest"] == digest(readback))
        need(closure["closed"] is True and terminal["complete"] is True)
        for s in (closure["closedSequence"], snapshot["sequence"], terminal["sequence"]):
            big_int(s)
        need(readback["sequence"] < closure["closedSequence"] < snapshot["sequence"] < terminal["sequence"])
        need(snapshot["closureDigest"] == digest(closure) and snapshot["receiptDigest"] == digest(receipts))
        need(terminal["snapshotDigest"] == digest(snapshot))
        if closure["phase"] == "before-fd":
            need(closure["descriptorSequence"] is None and not receipts)
            result.update(status="synthetic-zero", upper=0)
        elif closure["phase"] == "after-fd":
            big_int(closure["descriptorSequence"])
            need(readback["sequence"] < closure["descriptorSequence"] < closure["closedSequence"])
            need(result["lower"] == len(ROLES))
            result.update(status="synthetic-complete", upper=len(ROLES))
        else:
            need(False)
    except (ValueError, TypeError, RecursionError, KeyError):
        return result
    return result

def fixture(phase="after-fd", count=6):
    identity={"ref":"refs/heads/proof/test","workflow":"a"*40,"subject":"b"*40,"tree":"c"*40,
              "policy":"d"*64,"run":100,"job":101,"attempt":1,"lease":"e"*64}
    sender={"pid":42,"boot":"f"*64,"start":23,"namespace":99}
    arm={"identity":identity.copy(),"stage":"pre-descriptor","sequence":1,"acl":"owner-only"}
    readback={"identity":identity.copy(),"artifact":90,"digest":digest(arm),"sequence":2,"acl":"owner-only"}
    receipts=[{"identity":identity.copy(),"sender":sender.copy(),"ordinal":i+1,"role":ROLES[i],
               "recordHash":str(i)*64} for i in range(count)]
    closure={"identity":identity.copy(),"sender":sender.copy(),"armDigest":digest(arm),"readbackDigest":digest(readback),
             "descriptorSequence":3 if phase=="after-fd" else None,"closedSequence":4,"closed":True,"phase":phase}
    snapshot={"identity":identity.copy(),"sender":sender.copy(),"closureDigest":digest(closure),
              "receiptDigest":digest(receipts),"sequence":5}
    terminal={"identity":identity.copy(),"sender":sender.copy(),"snapshotDigest":digest(snapshot),"sequence":6,"complete":True}
    return [identity,sender,arm,readback,receipts,closure,snapshot,terminal]

class ContractTests(unittest.TestCase):
    def assert_no_authority(self, outcome):
        self.assertIs(outcome["realAdmission"],False)
        self.assertIs(outcome["providerCalled"],False)

    def test_exact_zero_and_six_only(self):
        for f, status, count in [(fixture("before-fd",0),"synthetic-zero",0),(fixture(),"synthetic-complete",6)]:
            out=classify(*f)
            self.assert_no_authority(out)
            self.assertEqual((out["status"],out["lower"],out["upper"]),(status,count,count))

    def test_wrong_arm_acl_digest_readback_disables_pre_handoff_evidence(self):
        for off,key,value in [(2,"acl","global"),(3,"acl","global"),(3,"digest","7"*64),
                              (3,"sequence",1),(3,"artifact",0),(3,"identity",None)]:
            f=fixture()
            f[off][key]=value
            out=classify(*f)
            self.assert_no_authority(out)
            self.assertFalse(out["preHandoffEvidence"])
            self.assertEqual((out["status"],out["lower"],out["upper"]),("unknown",0,None))

    def test_wrong_identity_each_field_refused(self):
        for key in IDS:
            f=fixture()
            f[5]["identity"][key]=None
            out=classify(*f)
            self.assert_no_authority(out)
            self.assertEqual(out["status"],"unknown")

    def test_failed_closure_same_pid_other_incarnation_and_snapshot_too_early(self):
        for index,key,value in [(5,"closed",False),(5,"descriptorSequence",1),(6,"sequence",3),
                                (5,"sender",{"pid":42,"start":24,"boot":"f"*64,"namespace":99})]:
            f=fixture()
            f[index][key]=value
            out=classify(*f)
            self.assert_no_authority(out)
            self.assertEqual((out["status"],out["lower"],out["upper"]),("unknown",6,None))

    def test_partial_and_runner_loss_do_not_prove_exact_count(self):
        for idx in (5,6,7):
            f=fixture(count=2)
            f[idx]=None
            out=classify(*f)
            self.assertEqual((out["status"],out["lower"],out["upper"]),("unknown",2,None))
        f=fixture(count=2)
        self.assertEqual(classify(*f)["status"],"unknown")

    def test_replay_and_mixed_records_fail_closed(self):
        for key,value in [("role","judge-a"),("ordinal",1),("recordHash","0"*64),
                          ("sender",None),("identity",None)]:
            f=fixture()
            f[4][1][key]=value
            self.assertEqual((classify(*f)["status"],classify(*f)["lower"]),("unknown",0))
        first=fixture()
        second=deepcopy(first)
        second[7]["snapshotDigest"]="d"*64
        self.assertEqual(classify(*second)["status"],"unknown")
        self.assertEqual(classify(*first)["status"],"synthetic-complete")

    def test_coercible_identity_types_fail_closed(self):
        f=fixture()
        f[3]["identity"]["attempt"]=True
        self.assertFalse(classify(*f)["preHandoffEvidence"])
        f=fixture()
        f[4][1]["sender"]["pid"]=42.0
        self.assertEqual(classify(*f)["lower"],0)

    def test_raw_or_unbounded_payloads_rejected(self):
        for offset in (2,3,5,6,7):
            f=fixture()
            f[offset]["rawError"]="x"*9000
            self.assertEqual(classify(*f)["status"],"unknown")
        f=fixture()
        f[4][0]["unexpected"]="x"
        self.assertEqual(classify(*f)["lower"],0)

if __name__=="__main__":
    if sys.argv!=[sys.argv[0],"--self-test"]:
        raise SystemExit(2)
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(ContractTests)
    ok=unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful()
    if ok:
        print("T17_READY_CONTRACT synthetic-only exact-joins=pass realAdmission=false providerCalled=false")
    raise SystemExit(0 if ok else 1)
