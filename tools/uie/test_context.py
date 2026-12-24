"""Check attachment, not just containment, using fabricated parser outputs."""
from copy import deepcopy
import unittest

from structure import detailed_frame, marked_frame


class ContextTest(unittest.TestCase):
    def test_passive_requires_patient_and_agent_and_one_named_actor(self):
        doc = {"tok/fine": ["展台", "被", "李云", "安装", "了", "。"],
               "pos/ctb": ["NN", "LB", "NR", "VV", "AS", "PU"],
               "ner/msra": [["李云", "PERSON", 2, 3]],
               "srl": [[["李云", "ARG0", 2, 3], ["安装", "PRED", 3, 4]]],
               "dep": [(2, "nsubjpass"), (0, "root"), (4, "nsubj"), (2, "dep"), (2, "dep"), (2, "punct")],
               "sdp": [[(4, "Pat")], [], [(4, "Agt")], [], [], []]}
        text = "".join(doc["tok/fine"])
        result = marked_frame(doc, text, 5)
        self.assertEqual(result["subjects"], [[8, 10]])
        self.assertEqual(result["object"], [5, 7])
        for key, index, value in [("sdp", 0, [(4, "Agt")]), ("dep", 2, (2, "nsubj")),
                                  ("pos/ctb", 1, "P"), ("sdp", 2, [])]:
            altered = deepcopy(doc)
            altered[key][index] = value
            self.assertIsNone(marked_frame(altered, text, 5))

    def test_secondary_predicate_cannot_supply_main_actor(self):
        words = ["在", "何明", "见证", "下", "李霞", "提交", "了", "材料", "。"]
        doc = {
            "tok/fine": words, "pos/ctb": ["P", "NR", "VV", "LC", "NR", "VV", "AS", "NN", "PU"],
            "ner/msra": [["何明", "PERSON", 1, 2], ["李霞", "PERSON", 4, 5]],
            "srl": [[["何明", "ARG0", 1, 2], ["见证", "PRED", 2, 3]],
                    [["在何明见证下", "ARGM-LOC", 0, 4], ["李霞", "ARG0", 4, 5],
                     ["提交", "PRED", 5, 6], ["材料", "ARG1", 7, 8]]],
            "dep": [(3, "case"), (3, "nsubj"), (6, "nmod:prep"), (3, "case"), (6, "nsubj"),
                    (0, "root"), (6, "aux:asp"), (6, "dobj"), (6, "punct")],
            "sdp": [[], [(3, "Agt")], [], [], [(6, "Agt")], [], [], [], []],
        }
        result = detailed_frame(doc, "".join(words), 9)
        self.assertEqual(result["subjects"], [[15, 17]])
        self.assertEqual(result["background"], [9, 15])
        self.assertNotIn("location", result)
        for key, i, value in [("dep", 2, (6, "conj")), ("sdp", 1, [(6, "Agt")]),
                              ("sdp", 4, []), ("ner/msra", 0, ["何明", "LOCATION", 1, 2])]:
            altered = deepcopy(doc)
            altered[key][i] = value
            self.assertIsNone(detailed_frame(altered, "".join(words), 9))
