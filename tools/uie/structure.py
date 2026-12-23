"""Narrow local analysis, no text/model labels are returned to the consumer."""
import re


def frame(doc, sentence):
    words = doc["tok/fine"]
    if "".join(words) != sentence or len(doc["srl"]) != 1:
        return None
    args = doc["srl"][0]
    if len(args) != 3 or [a[1] for a in args] != ["ARG0", "PRED", "ARG1"]:
        return None
    (_, _, a, b), (_, _, c, d), (_, _, e, f) = args
    if not (a == 0 < b == c < d == c+1 and d+1 == e < f == len(words)-1):
        return None
    if words[d] != "了" or doc["pos/ctb"][c] != "VV":
        return None
    if not any(tag in ("PERSON", "ORGANIZATION") and i == a and j == b
               for _, tag, i, j in doc["ner/msra"]):
        return None
    # Dependency heads are 1-based. SRL and named spans are half-open.
    dep = doc["dep"]
    if not (tuple(dep[c]) == (0, "root") and
            any(tuple(dep[i]) == (c+1, "nsubj") for i in range(a, b)) and
            any(tuple(dep[i]) == (c+1, "dobj") for i in range(e, f))):
        return None
    if not any((c+1, "Agt") in map(tuple, edges) for edges in doc["sdp"][a:b]):
        return None
    if doc["pos/ctb"][f-1] not in ("NN", "NR"):
        return None
    return [len("".join(words[:i])) for i in (a, b, d, e, f)]


def detailed_frame(doc, sentence, offset):
    words = doc["tok/fine"]
    if "".join(words) != sentence or len(doc["srl"]) != 1:
        return None
    bounds = [offset]
    for word in words:
        bounds.append(bounds[-1]+len(word))
    args = {}
    for literal, label, a, b in doc["srl"][0]:
        if label in args or not 0 <= a < b < len(words) or "".join(words[a:b]) != literal:
            return None
        args[label] = (a, b)
    if not {"ARG0", "ARG1", "PRED"} <= args.keys() or args.keys() - {
            "ARG0", "ARG1", "ARG2", "PRED", "ARGM-TMP", "ARGM-LOC", "ARGM-ADV"}:
        return None
    c, d = args["PRED"]
    dep = doc["dep"]
    if d != c+1 or doc["pos/ctb"][c] != "VV" or tuple(dep[c]) != (0, "root"):
        return None

    def attached(span, *labels):
        return any(dep[i][0] == c+1 and dep[i][1] in labels for i in range(*span))

    def named(span):
        return any(tag in ("PERSON", "ORGANIZATION") and (a, b) == span
                   for _, tag, a, b in doc["ner/msra"])

    def points(span):
        return [bounds[i] for i in span]

    a, b = args["ARG0"]
    passive = words[a] == "由" and args["ARG1"][0] == 0
    if passive:
        a += 1
    subjects = [(a, b)]
    if not named(subjects[0]):
        links = [i for i in range(a+1, b-1) if words[i] in ("和", "与", "及")]
        if len(links) != 1:
            return None
        subjects = [(a, links[0]), (links[0]+1, b)]
        if not all(named(span) for span in subjects):
            return None
    if not attached((a, b), "nmod:prep" if passive else "nsubj"):
        return None
    if not any((c+1, "Agt") in map(tuple, edges) for edges in doc["sdp"][a:b]):
        return None
    obj = args["ARG1"]
    if not attached(obj, "nsubj" if passive else "dobj", "dep") or doc["pos/ctb"][obj[1]-1] not in ("NN", "NR"):
        return None
    result = {"subjects": [points(s) for s in subjects], "predicate": points((c, d)),
              "object": points(obj), "span": [offset, offset+len(sentence)]}
    for key, label, prefixes in (("time", "ARGM-TMP", ("于",)),
                                 ("location", "ARGM-LOC", ("在",)),
                                 ("recipient", "ARG2", ("向", "给"))):
        if label not in args:
            continue
        left, right = args[label]
        if words[left] in prefixes:
            left += 1
        if left >= right or not attached((left, right), "nmod:prep", "nmod:tmod", "dobj", "advmod"):
            return None
        if key == "recipient" and not named((left, right)):
            return None
        result[key] = points((left, right))
    return result


def analyze(model, text):
    if len(text) > 256 or not re.fullmatch(r"[\u3400-\u9fff0-9，；。]+。", text):
        return []
    # Split only after a completed predicate. A date followed by a comma
    # stays in the clause. Every clause must independently prove its actor.
    parts = []
    start = 0
    for index, ch in enumerate(text):
        if ch in "；。" or (ch == "，" and "了" in text[start:index]):
            parts.append(text[start:index])
            start = index+1
    if not 1 <= len(parts) <= 4 or not all(5 <= len(s) <= 64 for s in parts):
        return []
    result = []
    offset = 0
    with model.han_lock:
        for sentence in parts:
            doc = model.han(sentence+"。", tasks=["tok/fine", "pos/ctb", "ner/msra", "dep", "srl", "sdp"])
            row = frame(doc, sentence+"。")
            if row is not None:
                row = [offset+i for i in row]
            else:
                row = detailed_frame(doc, sentence+"。", offset)
            if not row:
                return []
            result.append(row)
            offset += len(sentence)+1
    return result
