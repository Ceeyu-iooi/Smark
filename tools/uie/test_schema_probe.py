import unittest
from types import SimpleNamespace
from schema_probe import extract, windows


class Fake:
    tokenizer = SimpleNamespace(encode=lambda *a, **kw: SimpleNamespace(ids=[1, 2]))

    @staticmethod
    def _spans(prompt, part):
        for i in range(len(part)):
            if part.startswith(prompt, i):
                yield i, i + len(prompt), .88 if i < 50 else .95
        yield -1, 2, 1
        yield 1, 3, float("nan")
        yield 3, 7, .42


class ProbeTest(unittest.TestCase):
    def test_coverage(self):
        for text in ("。"*10000, "🚲"*1281, "甲"*221, "乙"*220):
            parts = list(windows(text, 220, 50))
            self.assertEqual(parts[0][0], 0)
            self.assertEqual(parts[-1][1], len(text))
            self.assertTrue(all(b-c == 50 and c > a for (a,b),(c,d) in zip(parts,parts[1:])))

    def test_same_occurrence_only(self):
        text = "📎"*180 + "星海公司" + "云"*34 + "星海公司" + "甲"*100
        self.assertEqual(extract(Fake(), "星海公司", text),
                         ([(180,184,.95), (218,222,.88)], 2))
        with self.assertRaises(TimeoutError):
            extract(Fake(), "星海公司", text, limit=1)
        with self.assertRaises(TimeoutError):
            extract(Fake(), "星海公司", text, deadline=0)


if __name__ == "__main__":
    unittest.main()
