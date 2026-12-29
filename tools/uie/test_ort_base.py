"""No downloads. Set SMARK_UIE_ONNX_PATH and UIE_BASE_DIR for the parity test."""
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from mini_cpu import MiniCPU
from ort_base import OrtBase
from schema_probe import polarity


class OrtTest(unittest.TestCase):
    def test_fail_closed_before_runtime(self):
        with self.assertRaisesRegex(ValueError, "vocabulary"):
            OrtBase("missing", b"bad")
        with patch("ort_base.VOCAB_DIGEST", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"):
            with self.assertRaisesRegex(ValueError, "graph"):
                OrtBase(__file__, b"")

    @unittest.skipUnless(os.environ.get("SMARK_UIE_ONNX_PATH") and os.environ.get("UIE_BASE_DIR"),
                         "Base comparison assets not supplied")
    def test_base_equivalence(self):
        root = Path(os.environ["UIE_BASE_DIR"])
        vocab = (root / "vocab.txt").read_bytes()
        ort = OrtBase(os.environ["SMARK_UIE_ONNX_PATH"], vocab)
        with (root / "model_state.pdparams").open("rb") as stream:
            cpu = MiniCPU(stream, vocab, json.loads((root / "config.json").read_text()))
        for prompt, text in [("组织机构名", "北京大学与复旦大学。"),
                             ("时间", "📌\r\n明天见，明天见。"),
                             ("金额", "数额合计1,200.50元。"),
                             ("时间", "明天见。" * 54),
                             ("情感倾向[正向,负向]", "味道太咸了。")]:
            pair = cpu.tokenizer.encode(prompt, text)
            np.testing.assert_allclose(cpu._predict(pair), ort._predict(pair), atol=2e-5, rtol=1e-5)
            def spans(model):
                return [(a, b) for a, b, _ in model._spans(prompt, text)]
            self.assertEqual(spans(cpu), spans(ort))
        self.assertEqual((polarity(cpu, text) or [None])[0], (polarity(ort, text) or [None])[0])
        with self.assertRaises(ValueError):
            ort._predict(ort.tokenizer.encode("日期", "文"*300))
