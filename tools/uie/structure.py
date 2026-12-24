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



def background(doc, selected, root):
    """Isolate the observer in a dependent clause from the main actor."""
    words, dep = doc["tok/fine"], doc["dep"]
    spans = [(a, b) for _, label, a, b in selected
             if label in ("ARGM-LOC", "ARGM-TMP", "ARGM-ADV")
             and 0 <= a < b <= root and words[a] == "在" and words[b-1] in ("时", "下", "期间")]
    if len(spans) != 1:
        return None
    a, b = spans[0]
    pred = b-2
    if pred <= a+1 or words[pred] not in {
            "指导", "陪同", "陪伴", "协助", "监督", "见证", "旁听", "在场", "主持", "帮助", "支持", "配合"}:
        return None
    if not (tuple(dep[pred]) == (root+1, "nmod:prep") and
            all(tuple(dep[i]) == (pred+1, "case") for i in (a, b-1)) and
            any(tuple(dep[i]) == (pred+1, "nsubj") for i in range(a+1, pred))):
        return None
    if not any(tag in ("PERSON", "ORGANIZATION") and (i, j) == (a+1, pred)
               for _, tag, i, j in doc["ner/msra"]):
        return None
    if not any((pred+1, "Agt") in map(tuple, edges) for edges in doc["sdp"][a+1:pred]):
        return None
    expected = [("ARG0", a+1, pred), ("PRED", pred, pred+1)]
    for row in doc["srl"]:
        if [(tag, i, j) for _, tag, i, j in row] == expected and all(
                literal == "".join(words[i:j]) for literal, _, i, j in row):
            return (a, b), row
    return None


def bounded_root(doc):
    # Other frames must belong to the nominal object or one proven adjunct.
    rows = doc["srl"]
    if len(rows) == 1:
        return rows[0]
    if not 2 <= len(rows) <= 5:
        return None
    dep = doc["dep"]; n = len(doc["tok/fine"])
    if not (len(dep) == len(doc["pos/ctb"]) == n):
        return None
    roots = [i for i, (head, role) in enumerate(dep) if head == 0 and role == "root"]
    if len(roots) != 1: return None
    root = roots[0]
    def unique(row, label):
        values = [(a, b) for _, key, a, b in row if key == label]
        return values[0] if len(values) == 1 else None
    main = [row for row in rows if unique(row, "PRED") == (root, root+1)]
    if len(main) != 1: return None
    chosen = main[0]; obj = unique(chosen, "ARG1")
    if not obj: return None
    lo, hi = obj
    if not (root < lo < hi <= n-1): return None
    heads = [i for i in range(lo, hi) if tuple(dep[i]) == (root+1, "dobj")]
    if len(heads) != 1 or doc["pos/ctb"][heads[0]] not in ("NN","NR"): return None
    # Do not let mere token containment replace attachment or accept cycles.
    for i in range(lo, hi):
        seen = set()
        while i != heads[0]:
            if i in seen or not lo <= i < hi: return None
            seen.add(i); i = dep[i][0]-1
    context = background(doc, chosen, root)
    for row in rows:
        if row is chosen or (context and row is context[1]): continue
        pred = unique(row, "PRED")
        if pred is None or pred[1] != pred[0]+1 or not row: return None
        for literal, _, a, b in row:
            if not (lo <= a < b <= hi and "".join(doc["tok/fine"][a:b]) == literal): return None
    return chosen

def detailed_frame(doc, sentence, offset):
    words = doc["tok/fine"]
    selected = bounded_root(doc)
    if "".join(words) != sentence or selected is None:
        return None
    bounds = [offset]
    for word in words:
        bounds.append(bounds[-1]+len(word))
    args = {}
    for literal, label, a, b in selected:
        if label in args or not 0 <= a < b < len(words) or "".join(words[a:b]) != literal:
            return None
        args[label] = (a, b)
    if not {"ARG0", "ARG1", "PRED"} <= args.keys() or args.keys() - {
            "ARG0", "ARG1", "ARG2", "PRED", "ARGM-TMP", "ARGM-LOC", "ARGM-ADV", "ARGM-DIS"}:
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
    context = background(doc, selected, c)
    if context:
        result["background"] = points(context[0])
    # A leading discourse connective is a boundary, not a date or part of
    # the next actor. It must attach to this predicate, not its object.
    if offset and words[0] in ("随后", "然后", "之后", "接着", "后来", "此后"):
        discourse = [key for key in ("ARGM-DIS", "ARGM-ADV", "ARGM-TMP") if args.get(key) == (0, 1)]
        if len(discourse) != 1 or tuple(dep[0]) not in ((c+1, "advmod"), (c+1, "nmod:tmod")):
            return None
        result["connective"] = points(args.pop(discourse[0]))
    if "ARGM-DIS" in args:
        return None
    for key, label, prefixes in (("time", "ARGM-TMP", ("于",)),
                                 ("location", "ARGM-LOC", ("在",)),
                                 ("recipient", "ARG2", ("向", "给"))):
        if label not in args or (context and args[label] == context[0]):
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


def marked_frame(doc, sentence, offset):
    """Verify a passive patient or a preposed transfer in a single clause.

    HanLP can attach the root to 被 or split 转交给 into a predicate and
    complement. Recover only when dependency direction and SDP roles agree.
    """
    words, dep = doc["tok/fine"], doc["dep"]
    if "".join(words) != sentence or len(doc["srl"]) != 1:
        return None
    marks = [i for i, w in enumerate(words) if w in ("被", "把", "将")]
    if len(marks) != 1 or marks[0] == 0:
        return None
    m = marks[0]
    passive = words[m] == "被"
    n = len(words)-1
    bounds = [offset]
    for word in words:
        bounds.append(bounds[-1]+len(word))

    def named(a, b):
        return any(tag in ("PERSON", "ORGANIZATION") and (i, j) == (a, b)
                   for _, tag, i, j in doc["ner/msra"])

    def has(a, b, parent, label):
        return any(tuple(dep[i]) == (parent+1, label) for i in range(a, b))

    def semantic(a, b, label):
        return any((p+1, label) in map(tuple, row) for row in doc["sdp"][a:b])

    if passive:
        p = n-2
        if not (p > m+1 and words[n-1] == "了" and doc["pos/ctb"][m] == "LB"
                and tuple(dep[m]) == (0, "root") and tuple(dep[p]) == (m+1, "dep")
                and has(0, m, m, "nsubjpass") and has(m+1, p, p, "nsubj")
                and named(m+1, p) and not named(0, m)):
            return None
        a, b, left, right, stop = m+1, p, 0, m, p+1
    else:
        p = dep[m][0]-1
        if not (m+1 < p < n-1 and tuple(dep[m]) == (p+1, "aux:ba")
                and tuple(dep[p]) == (0, "root") and has(0, m, p, "nsubj")
                and named(0, m) and doc["pos/ctb"][m] == "BA"):
            return None
        stop = p+1
        if words[stop] == "给" and tuple(dep[stop]) == (p+1, "advmod:rcomp"):
            stop += 1
        r = stop + int(words[stop] == "了")
        if not (r < n and named(r, n) and has(r, n, p, "dobj")
                and semantic(r, n, "Datv") and has(m+1, p, p, "dep")):
            return None
        a, b, left, right = 0, m, m+1, p
    if not (doc["pos/ctb"][p] == "VV" and doc["pos/ctb"][right-1] in ("NN", "NR")
            and semantic(a, b, "Agt") and semantic(left, right, "Pat")):
        return None
    allowed = {"ARG0": {(a, b)}, "ARG1": {(left, right)}, "PRED": {(p, p+1)}}
    if not passive:
        allowed["ARG2"] = {(r, n)}
        if stop == p+2:
            allowed["PRED"].add((p+1, stop))
    seen = set()
    for literal, tag, i, j in doc["srl"][0]:
        if tag in seen or (i, j) not in allowed.get(tag, ()) or literal != "".join(words[i:j]):
            return None
        seen.add(tag)
    if not {"ARG0", "PRED"} <= seen:
        return None
    out = {"span": [offset, bounds[-1]], "subjects": [[bounds[a], bounds[b]]],
           "predicate": [bounds[p], bounds[stop]], "object": [bounds[left], bounds[right]],
           "marker": [bounds[m], bounds[m+1]]}
    if not passive:
        out["recipient"] = [bounds[r], bounds[n]]
    return out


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
            row = marked_frame(doc, sentence+"。", offset) if re.search("[被把将]", sentence) else None
            if row is None:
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
