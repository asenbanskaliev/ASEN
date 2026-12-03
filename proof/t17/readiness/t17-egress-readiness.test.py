import importlib.util,json,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("inspect_t17",Path(__file__).with_name("t17-egress-readiness.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ReadOnly(unittest.TestCase):
 def test_docker_categories_no_raw_names_or_addresses(self):
  raw={"nftables":[{"chain":{"family":"inet","table":"PRIVATE_TABLE","name":"private-chain","hook":"forward"}},
   {"chain":{"family":"ip","table":"docker-bridges","name":"pst","hook":"postrouting"}},
   {"rule":{"expr":[{"match":{"right":"198.51.100.55"}}]}},{"flowtable":{"name":"private-offload"}}]}
  x=m.bounded_nft(raw)
  self.assertEqual((x["forwardHooks"],x["postroutingHooks"],x["flowtableObjects"]),(1,1,1))
  self.assertFalse(x["compatibleWithVirginStrictPlan"])
  self.assertNotRegex(json.dumps(x),r"PRIVATE|private-|docker|198\.51")
  self.assertEqual(m.legacy("# ignored\n*filter\n:FORWARD DROP [0:0]\n-A FORWARD -j DOCKER\nCOMMIT")["forwardDenyPolicies"],1)
  self.assertFalse(m.legacy("# ignored\n*filter\n:FORWARD DROP [0:0]\n-A FORWARD -j DOCKER\nCOMMIT")["compatibleWithVirginStrictPlan"])
 def test_malformed_rule_or_ro_query_cannot_score_clean(self):
  with self.assertRaises(m.Unknown):m.bounded_nft({"nftables":[{"chain":None}]})
  with self.assertRaises(m.Unknown):m.legacy("unverified error text")
  with patch.object(m,"read_only",side_effect=OSError):
   r=m.gather()
   self.assertEqual(r["result"],"HOST_READINESS_UNVERIFIED")
   self.assertFalse(r["nft"]["readable"]);self.assertFalse(r["routes"]["readable"])
 def test_default_route_is_aggregate_and_not_exact_endpoint(self):
  p=[{"table":"local"},{"table":"main","priority":32766},{"table":"default","priority":32767}]
  r=m.route_summary([{"dst":"default","dev":"private-eth-name","gateway":"192.0.2.1"}],[],p)
  self.assertTrue(r["defaultTopologySuitableForLaterExactRouteCheck"])
  self.assertFalse(r["publicRouteCanBeAssessedWithoutAddress"])
  self.assertNotRegex(json.dumps(r),r"private-eth|192\.0\.2")
  self.assertFalse(m.route_summary([{"dst":"default","dev":"private"}],[],[])["onlyStandardIpv4PolicyRules"])
 def test_aggregate_compatible_still_does_not_authorize_egress(self):
  def readonly(argv):
   if argv[-1] in ("--version","-V","version"):return "test 1.2.3 host-private-build"
   if argv[0]=="/usr/sbin/nft":return '{"nftables":[]}'
   if "legacy" in argv[0]:return ""
   if "rule" in argv:return '[{"table":"local"},{"table":"main","priority":32766},{"table":"default","priority":32767}]'
   if "-4" in argv:return '[{"dev":"eth0","dst":"default","gateway":"192.0.2.1"}]'
   return "[]"
  with patch.object(m,"read_only",side_effect=readonly),patch.object(m.Path,"read_text",return_value="1\n"):
   r=m.gather();self.assertEqual(r["result"],"HOST_SHAPE_COMPATIBLE_EXACT_SIGNED_ROUTE_UNVERIFIED")
   self.assertFalse(r["exactSignedAddressChecked"]);self.assertEqual(r["targetNetworkPackets"],0)
   self.assertNotRegex(json.dumps(r),r"192\.0\.2|host-private")
if __name__=="__main__":unittest.main()

