import unittest
from ragtron.grade_r3 import GradeError, docker_arguments, score_predictions

CASES=[{"caseId":"one","claims":[{"claimId":"c1","text":"ok","supported":True},{"claimId":"c2","text":"lie","supported":False}]},{"caseId":"two","claims":[{"claimId":"c3","text":"lie","supported":False}]}]
class RoundThreeGraderTests(unittest.TestCase):
 def test_global_micro_f1_awards_partial_credit(self):
  result=score_predictions(CASES,[{"caseId":"one","labels":[{"claimId":"c1","supported":True},{"claimId":"c2","supported":False}]},{"caseId":"two","labels":[{"claimId":"c3","supported":True}]}])
  self.assertEqual(result["precision"],1.0); self.assertEqual(result["recall"],.5); self.assertAlmostEqual(result["f1"],2/3)
 def test_rejects_incomplete_duplicate_and_unknown_claims(self):
  bads=[[{"claimId":"c1","supported":True}],[{"claimId":"c1","supported":True},{"claimId":"c1","supported":False}],[{"claimId":"c1","supported":True},{"claimId":"bad","supported":False}]]
  for labels in bads:
   with self.assertRaises(GradeError): score_predictions(CASES,[{"caseId":"one","labels":labels},{"caseId":"two","labels":[{"claimId":"c3","supported":False}]}])
 def test_docker_command_removes_network_and_privileges(self):
  args=docker_arguments(__file__,__file__)
  for item in ("--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges","--user","65534:65534","--cpus","1","--memory","512m","--pids-limit","64"): self.assertIn(item,args)
