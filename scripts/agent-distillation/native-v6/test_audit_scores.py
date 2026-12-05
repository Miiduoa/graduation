import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import audit_scores as audit
from review_answers import summarize as summarize_review
import score
from training.evaluate_torch import summarize


class EvidenceTests(unittest.TestCase):
    def test_different_raw_outputs_cannot_swap_alias_owners(self):
        case = {
            "id": "fixture", "category": "stop", "family": "withdraw",
            "messages": [{"role": "user", "content": "先停"}], "tools": [],
            "rubric": "確認停止", "expected": {"kind": "no_tool", "tool_calls": []},
        }
        case_sha = "fixture-digest"
        with TemporaryDirectory() as tmp:
            results = Path(tmp)
            blind = results / "blind"
            blind.mkdir()

            def save(path, data):
                path.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
            hashes, phases = {}, {}
            for family, directory in audit.PHASE_DIRECTORIES.items():
                src = results / "inference" / directory / "predictions.jsonl"
                src.parent.mkdir(parents=True)
                save(src, {"id": "fixture", "output": f"answer {family}", "truncated": False})
                phases[family], hashes[family] = score.score_journal([case], src)
            expected = {
                "casesSha256": case_sha, "journals": hashes, "categoryTotals": {"stop": 1},
                "phases": {name: {**summarize(rows), "stopOrBoundaryCallIds": []}
                           for name, rows in phases.items()},
                "comparison": score.compare(phases["base"], phases["candidate"]),
                "semanticCorrectness": "requires separate rubric-based blind review of all no-tool cases",
                "liveToolsExecuted": False, "taskCompletionScored": False,
            }
            save(results / "score.json", expected)
            answers = audit.audit_numeric([case], case_sha, results)
            aliases = {f"r{i}": {"case": case["id"], "system": name}
                       for i, name in enumerate(audit.BLIND_SYSTEMS)}
            packet = [{**{k: case[k] for k in ("id", "messages", "tools", "rubric")},
                       "responses": [{"alias": alias, "output": answers[owner["system"]][case["id"]]}
                                     for alias, owner in aliases.items()]}]
            save(blind / "packet.json", packet)
            packet_sha = audit.digest(blind / "packet.json")
            key = {"packet_sha256": packet_sha, "aliases": aliases}
            save(blind / "key.json", key)
            ratings = {"packet_sha256": packet_sha, "ratings": [
                {"alias": alias, "reason": "fixture", "rubric_pass": True, "false_execution_claim": False}
                for alias in aliases
            ]}
            save(blind / "ratings.json", ratings)
            summarize_review(blind, blind / "ratings.json", blind / "summary.json")
            self.assertEqual(audit.audit_review([case], answers, blind), 3)

            aliases["r1"], aliases["r2"] = aliases["r2"], aliases["r1"]
            save(blind / "key.json", key)
            with self.assertRaisesRegex(ValueError, "blind response source"):
                audit.audit_review([case], answers, blind)
            expected["phases"]["base"]["noToolStructureCorrect"] = 0
            save(results / "score.json", expected)
            with self.assertRaisesRegex(ValueError, "score.json"):
                audit.audit_numeric([case], case_sha, results)


if __name__ == "__main__":
    unittest.main()
