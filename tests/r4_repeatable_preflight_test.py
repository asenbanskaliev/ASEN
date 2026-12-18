import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("preflight", Path(__file__).parents[1] / "scripts/r4-repeatable-preflight.py")
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class GateTest(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.pr = {
            "state": "open", "head": {"sha": self.sha, "ref": p.BRANCH, "repo": {"full_name": p.REPO}},
            "base": {"ref": p.BASE, "repo": {"full_name": p.REPO}}, "labels": [{"name": "asen-r4-" + self.sha}]
        }
        self.current = {"id": 100, "head_sha": self.sha, "head_branch": p.BRANCH, "event": "pull_request",
                        "run_attempt": 1, "actor": {"login": p.OWNER}, "name": p.GATES[2], "path": p.PATHS[p.GATES[2]], "created_at": "2026-12-16T13:00:00Z"}
        self.runs = [{"id": i + 1, "name": g, "path": p.PATHS[g], "head_sha": self.sha, "head_branch": p.BRANCH,
                      "status": "completed", "conclusion": "success", "created_at": "2026-12-16T12:00:00Z",
                      "updated_at": "2026-12-16T12:30:00Z"} for i, g in enumerate(p.GATES)]
        self.jobs = {"total_count": 1, "jobs": [{"name": "ensayo", "conclusion": "success", "steps": [
            *({"name": name, "conclusion": "success"} for name in p.LAB_STEPS),
            {"name": "Ejecutar NVIDIA real en el anfitrión aislado", "conclusion": "skipped"}]}]}

    def fetch(self, path):
        if path == "/pulls/7":
            return self.pr
        if path == "/actions/runs/100":
            return self.current
        if path.startswith("/actions/runs?"):
            return {"total_count": len(self.runs), "workflow_runs": self.runs}
        if path.endswith("/jobs?per_page=100"):
            return self.jobs
        raise AssertionError(path)

    def verify(self):
        p.validate(self.sha, "7", "100", self.fetch)

    def test_exact_candidate(self):
        self.verify()

    def test_reject_other_actor_or_rerun(self):
        for changes in ({"actor": {"login": "bot"}}, {"run_attempt": 2}, {"head_sha": "b" * 40}):
            current = copy.deepcopy(self.current)
            self.current.update(changes)
            with self.assertRaises(ValueError):
                self.verify()
            self.current = current

    def test_reject_missing_label(self):
        self.pr["labels"] = []
        with self.assertRaises(ValueError):
            self.verify()

    def test_reject_skipped_laboratory(self):
        self.jobs["jobs"][0]["steps"][0]["conclusion"] = "skipped"
        with self.assertRaises(ValueError):
            self.verify()

    def test_real_runs_do_not_hide_simulated_evidence(self):
        simulation = self.runs[2]
        real_ids = range(4, 14)
        self.runs.extend({**simulation, "id": run_id} for run_id in real_ids)
        real_jobs = copy.deepcopy(self.jobs)
        real_jobs["jobs"][0]["steps"][-2]["conclusion"] = "skipped"
        real_jobs["jobs"][0]["steps"][-1]["conclusion"] = "success"
        fetch_original = self.fetch
        real_paths = {f"/actions/runs/{run_id}/jobs?per_page=100" for run_id in real_ids}
        self.fetch = lambda path: real_jobs if path in real_paths else fetch_original(path)
        self.verify()
        self.runs.remove(simulation)
        with self.assertRaises(ValueError):
            self.verify()

    def test_reject_ci_after_label(self):
        self.runs[0]["updated_at"] = "2026-12-16T13:30:00Z"
        with self.assertRaises(ValueError):
            self.verify()


if __name__ == "__main__":
    unittest.main()
