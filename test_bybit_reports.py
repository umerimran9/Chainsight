import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from inference_engines.bybit.investigation_reports import report_analysis


PRIMARY = "gemini-3.5-flash-lite"
BACKUP = "gemini-3.1-flash-lite"
EVIDENCE = {"transactions": [{"evidence_id": "tx_1"}]}
REPORT = {
    "summary": {"title": "Transfer summary", "description": "The recorded transfer was reviewed.", "evidence_ids": ["tx_1"]},
    "observations": [],
    "potential_red_flags": [],
    "limitations": ["One available transfer."],
    "recommended_review": ["Check the linked receipt."],
}
RESPONSE = SimpleNamespace(text=json.dumps(REPORT))


class ProviderError(Exception):
    def __init__(self, code):
        self.code = code


class GeminiReportTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.generate = Mock()
        self.client = SimpleNamespace(models=SimpleNamespace(generate_content=self.generate))

    def run_report(self):
        return report_analysis(EVIDENCE, self.directory, "gemini", PRIMARY, self.client, fallback_model=BACKUP)

    def test_backup_result_is_cached_under_the_model_that_generated_it(self):
        self.generate.side_effect = [ProviderError(429), RESPONSE]

        analysis, provenance = self.run_report()
        self.assertEqual(analysis, REPORT)
        self.assertEqual(provenance["model"], BACKUP)
        self.assertEqual([call.kwargs["model"] for call in self.generate.call_args_list], [PRIMARY, BACKUP])
        self.assertEqual(self.run_report(), (analysis, provenance))
        self.assertEqual(self.generate.call_count, 2)

    def test_invalid_citations_trigger_the_backup(self):
        bad = {**REPORT, "summary": {**REPORT["summary"], "evidence_ids": ["tx_999"]}}
        self.generate.side_effect = [SimpleNamespace(text=json.dumps(bad)), RESPONSE]

        self.assertEqual(self.run_report()[1]["model"], BACKUP)
        self.assertEqual(self.generate.call_count, 2)

    def test_unwritable_cache_does_not_discard_a_valid_report(self):
        self.generate.return_value = RESPONSE

        with patch("inference_engines.bybit.investigation_reports.save_json", side_effect=PermissionError):
            analysis, provenance = self.run_report()

        self.assertEqual(analysis, REPORT)
        self.assertEqual(provenance["model"], PRIMARY)
        self.assertEqual(self.generate.call_count, 1)

    def test_rejected_shared_credentials_do_not_repeat_the_request(self):
        self.generate.side_effect = ProviderError(401)

        with self.assertRaises(ProviderError):
            self.run_report()
        self.assertEqual(self.generate.call_count, 1)


if __name__ == "__main__":
    unittest.main()
