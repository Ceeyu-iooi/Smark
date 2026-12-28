"""Offline routing, boundary and offset-cache regression. No model downloads."""
from collections import OrderedDict
import unittest

from dual import Dual


class RoutingTest(unittest.TestCase):
    def test_routing_and_cache(self):
        model = Dual.__new__(Dual)
        model.cache = OrderedDict()
        calls = []

        def names(part):
            calls.append("names")
            if "星海公司" in part:
                start = part.index("星海公司")
                yield start, start + 4, "ORGANIZATION", "hanlp2", None

        model.names = names
        model.window = lambda part: calls.append("base") or []
        model.propose("短" * 80)
        self.assertEqual(calls, ["base"])
        calls.clear()
        text = "甲" * 218 + "星海公司" + "乙" * 20
        first = model.propose(text)
        self.assertEqual(calls, ["names", "names"])
        self.assertEqual([r["start"] for r in first], [218])
        self.assertEqual(model.propose(text), first)
        self.assertEqual(len(calls), 2)
        self.assertNotIn("星海公司", repr(model.cache))
        for i in range(260):
            model.propose(str(i))
        self.assertEqual(len(model.cache), 256)


class LocalHeadIsolationTest(unittest.TestCase):
    def test_completed_head_survives_torn_optional_head(self):
        from serve import analyze_local
        from types import SimpleNamespace
        source = "今天林澄来到星海公司。"
        model = Dual.__new__(Dual)
        model.cache = OrderedDict()
        calls = []
        def names(text):
            calls.append("names")
            yield 2, 4, "PERSON", "hanlp2", None
        def spans(prompt, text):
            calls.append(prompt)
            if prompt == "组织机构名":
                yield 6, 10, 0.99  # prefix of interrupted head must be discarded
                raise RuntimeError("optional inference failed")
            if prompt == "时间":
                yield 0, 2, 0.95
        model.names = names
        model.base = SimpleNamespace(_spans=spans)
        partial = analyze_local(model, source, "ner-independent")
        self.assertEqual(partial["incompleteHeads"], ["ORGANIZATION"])
        self.assertEqual([r["surface"] for r in partial["rows"]], ["今天", "林澄"])
        self.assertEqual(len(model.cache), 0)
        with self.assertRaises(RuntimeError):
            analyze_local(model, source, None)  # legacy path unchanged
        model.base._spans = lambda *args: []
        ok = analyze_local(model, source, "ner-independent")
        self.assertNotIn("incompleteHeads", ok)
        count = len(calls)
        self.assertEqual(ok, analyze_local(model, source, None))
        self.assertEqual(len(calls), count)
        self.assertEqual(len(model.cache), 1)


if __name__ == "__main__":
    unittest.main()
