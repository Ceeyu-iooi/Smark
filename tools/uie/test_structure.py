"""Offline worker regression tests. No model download or external endpoint."""
import os
import tempfile
import unittest
from pathlib import Path
from threading import Lock
from types import SimpleNamespace
from unittest.mock import Mock

from spelling import Spelling
from structure import analyze


def transfer():
    return {
        "tok/fine": ["王明", "昨天", "向", "张华", "移交", "了", "显微镜", "。"],
        "pos/ctb": ["NR", "NT", "P", "NR", "VV", "AS", "NN", "PU"],
        "ner/msra": [["王明", "PERSON", 0, 1], ["张华", "PERSON", 3, 4]],
        "srl": [[["王明", "ARG0", 0, 1], ["昨天", "ARGM-TMP", 1, 2],
                 ["向张华", "ARG2", 2, 4], ["移交", "PRED", 4, 5], ["显微镜", "ARG1", 6, 7]]],
        "dep": [(5, "nsubj"), (5, "nmod:tmod"), (4, "case"), (5, "nmod:prep"),
                (0, "root"), (5, "aux:asp"), (5, "dobj"), (5, "punct")],
        "sdp": [[(5, "Agt")]] + [[] for _ in range(7)],
    }


class StructuredRoles(unittest.TestCase):
    sentence = "王明昨天向张华移交了显微镜。"

    def test_repeat_offsets(self):
        model = SimpleNamespace(han_lock=Lock(), han=Mock(return_value=transfer()))
        first, second = analyze(model, self.sentence * 2)
        self.assertEqual(first, dict(subjects=[[0, 2]], time=[2, 4], recipient=[5, 7],
                                     predicate=[7, 9], object=[10, 13], span=[0, 14]))
        self.assertEqual(second["recipient"], [19, 21])
        self.assertEqual(second["span"], [14, 28])

    def test_conflict_does_not_return_partial_frame(self):
        for field in ("dep", "ner/msra", "srl", "sdp"):
            with self.subTest(missing=field):
                doc = transfer()
                if field == "dep":
                    doc[field][3] = (7, "nmod:prep")
                elif field == "ner/msra":
                    doc[field].pop()
                elif field == "srl":
                    doc[field][0][2][0] = "向李华"
                else:
                    doc[field][0] = []
                model = SimpleNamespace(han_lock=Lock(), han=Mock(side_effect=[transfer(), doc]))
                self.assertEqual(analyze(model, self.sentence * 2), [])


class OfflineSpelling(unittest.TestCase):
    def test_bad_asset_rejected_before_loading(self):
        with tempfile.TemporaryDirectory() as root:
            Path(root, "config.json").write_text("{}", encoding="utf8")
            with self.assertRaisesRegex(ValueError, "Unexpected spelling asset"):
                Spelling(root)

    @unittest.skipUnless(os.getenv("SMARK_CSC_DIR"), "optional verified CSC assets")
    def test_model_offsets(self):
        model = Spelling(os.environ["SMARK_CSC_DIR"])
        edits = model.propose("我己经到家了。")
        self.assertTrue(any(i == 1 and ch == "已" and .95 <= score <= 1 for i, ch, score in edits))
        self.assertEqual(model.propose("字" * 257), [])

    @unittest.skipUnless(os.getenv("SMARK_CSC_DIR"), "optional verified CSC assets")
    def test_compact_inference(self):
        import torch
        engine = Spelling(os.environ["SMARK_CSC_DIR"], compact=True)
        model = engine.model
        self.assertIs(model.get_input_embeddings().weight, model.get_output_embeddings().weight)
        self.assertEqual(model.bert.encoder.layer[0].intermediate.dense.weight.dtype, torch.float16)
        self.assertEqual(model.get_input_embeddings().weight.dtype, torch.float32)
        edits = engine.propose("我己经到家了。")
        self.assertTrue(any(i == 1 and ch == "已" and .95 <= score <= 1 for i, ch, score in edits))


if __name__ == "__main__":
    unittest.main()
