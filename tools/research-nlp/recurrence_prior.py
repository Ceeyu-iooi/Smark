"""Bounded, optional positional prior; no lexicon, training text, or network requests."""
import json
import math
from pathlib import Path
import re

SCHEMA = "smark.keyword-prior.v1"
HAN = re.compile(r"[\u3400-\u9fff]{2,4}\Z")
RUN = re.compile(r"[\u3400-\u9fff]+")
N_FEATURES = 10
MAX_WINDOW = 256


def collect(text, wanted=None):
    """Extract exact grounded n-grams or score only known words in one bounded window."""
    prefix = text[:MAX_WINDOW]
    hits = {}
    for run in RUN.finditer(prefix):
        start, end = run.span()
        for i in range(start, end - 1):
            for n in range(2, min(4, end - i) + 1):
                word = prefix[i:i+n]
                if wanted is not None and word not in wanted:
                    continue
                if word not in hits:
                    hits[word] = [0, i, i, 0, 0]
                acc = hits[word]
                acc[0] += 1
                acc[2] = i
                acc[3] += int(i == start)
                acc[4] += int(i+n == end)
    return hits


def features(word, hit, width):
    total, first, last, left, right = hit
    n = len(word)
    width = max(1, min(width, MAX_WINDOW))
    return [1., math.log1p(total), float(n == 2), float(n == 3),
            first / width, (last-first) / width, left / total, right / total,
            min(1., total*n/width), len(set(word))/n]


def load_weights(filename):
    path = Path(filename)
    with path.open("rb") as handle:
        payload = handle.read(4097)
    if len(payload) > 4096:
        raise ValueError("Oversized keyword head")
    model = json.loads(payload)
    if not isinstance(model, dict) or set(model) != {"schema", "weights"} or model["schema"] != SCHEMA:
        raise ValueError("Unsupported keyword head")
    weights = model["weights"]
    if (not isinstance(weights, list) or len(weights) != N_FEATURES or
        any(type(x) not in (float,int) or not math.isfinite(x) or abs(x)>32 for x in weights)):
        raise ValueError("Invalid keyword head")
    return weights


def reorder(words, text, weights, protected=3):
    """Keep protected identities, untouched ineligible positions and the grounded candidate set."""
    if weights is None or len(words) <= protected+1:
        return words
    candidates = {w for w in words[protected:] if HAN.fullmatch(w)}
    if len(candidates) < 2:
        return words
    hits = collect(text, candidates)
    positions = [i for i in range(protected,len(words)) if words[i] in hits]
    if len(positions) < 2:
        return words
    scores = {w:sum(a*b for a,b in zip(weights,features(w,hits[w],len(text)))) for w in hits}
    result = list(words)
    ordered = sorted((words[i] for i in positions),key=lambda w:-scores[w])
    for i,w in zip(positions,ordered):
        result[i]=w
    return result
