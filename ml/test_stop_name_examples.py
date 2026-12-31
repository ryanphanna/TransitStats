"""The made-up stop-name examples the JavaScript tests read too (PLA-1370). Standard library only.

Run: python3 -m unittest ml/test_stop_name_examples.py
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from stop_canon import ml_index  # noqa: E402

with open(os.path.join(HERE, "stop_name_examples.json"), encoding="utf-8") as f:
    FIXTURE = json.load(f)


class StopNameExamplesTest(unittest.TestCase):
    def test_examples(self):
        index = ml_index(FIXTURE["library"])
        for e in FIXTURE["examples"]:
            with self.subTest(e["why"]):
                self.assertEqual(index.canon(e["name"], e["agency"]), e["expected"])


if __name__ == "__main__":
    unittest.main()
