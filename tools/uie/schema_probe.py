"""Opt-in CPU research path. No HTTP handler, model downloads or accepted labels."""
from math import isfinite
from time import monotonic


def windows(text, width, overlap):
    """Return bounded slices of the original, never split on a normalized copy."""
    if not 0 < overlap < width // 2:
        raise ValueError("invalid overlap")
    start = 0
    while start < len(text):
        end = min(start + width, len(text))
        if end < len(text):
            # Keep at least two overlaps, even with many short sentences.
            floor = start + max(2 * overlap, width * 3 // 4)
            end = next((i for i in range(end, floor, -1)
                        if text[i-1] in "。！？；\n"), end)
        yield start, end
        if end == len(text):
            break
        start = end - overlap


def extract(model, prompt, text, *, limit=96, deadline=None, threshold=0.5):
    """One schema per pass. Partial evidence must not look like a complete scan."""
    if not (0 < len(text) <= 10000 and 0 < len(prompt) <= 48 and prompt.strip()
            and 0 < limit <= 128 and 0 <= threshold <= 1):
        raise ValueError("invalid experiment bounds")
    # Each source code point normally contributes <=1 token. Verify the
    # actual pair as well (case folding / Unicode normalization can expand).
    width = min(220, 256 - 3 - len(model.tokenizer.encode(prompt, add_special_tokens=False).ids))
    if width < 120:
        raise ValueError("prompt too long")
    found = {}
    calls = 0
    for start, stop in windows(text, width, 50):
        part = text[start:stop]
        if not part.strip():
            continue
        if calls >= limit or (deadline is not None and monotonic() >= deadline):
            raise TimeoutError("incomplete UIE scan")
        calls += 1
        for a, b, prob in model._spans(prompt, part):
            if not (0 <= a < b <= len(part) and b-a <= 48 and
                    isfinite(prob) and threshold <= prob <= 1):
                continue
            if (a == 0 and start) or (b == len(part) and stop < len(text)):
                continue
            key = start+a, start+b
            if not text[key[0]:key[1]].strip():
                continue
            found[key] = max(prob, found.get(key, 0))
    if deadline is not None and monotonic() >= deadline:
        raise TimeoutError("incomplete UIE scan")
    # Keep alternatives separate: no forced deletion of legitimate nested spans.
    return [(a, b, found[a, b]) for a, b in sorted(found)], calls


def polarity(model, text):
    """Classification answers live in the prompt, never in source coordinates."""
    prompt = "情感倾向[正向,负向]"
    pair = model.tokenizer.encode(prompt, text)
    if not text.strip() or len(pair.ids) > 256:
        return None
    starts, ends = model._predict(pair)
    choices = []
    for word in ("正向", "负向"):
        a = prompt.index(word)
        indices = [i for i, s in enumerate(pair.sequence_ids) if s == 0
                   and a <= pair.offsets[i][0] < a+len(word)]
        if not indices or pair.offsets[indices[0]][0] != a or pair.offsets[indices[-1]][1] != a+len(word):
            continue
        p = float(starts[indices[0]]) * float(ends[indices[-1]])
        if p >= .8:
            choices.append(("POSITIVE" if word == "正向" else "NEGATIVE", p))
    return choices[0] if len(choices) == 1 else None
