"""Offline HanLP 2 MSRA + UIE Base v1.1. Only source-aligned suggestions leave the worker."""
import hashlib
import json
import os
from collections import OrderedDict
import re
from threading import Lock


class Dual:
    def __init__(self, root):
        import torch
        import hanlp
        torch.set_num_threads(1)
        self.cache = OrderedDict()
        self.han_lock = Lock()
        self.han = hanlp.load(str(next(root.glob("close_*"))), devices=-1)
        # Explicit opt-in. A bad graph must not silently change the measured runtime.
        graph = os.getenv("SMARK_UIE_ONNX_PATH", os.getenv("SEMANOTE_UIE_ONNX_PATH"))
        if graph:
            from ort_base import OrtBase
            self.base = OrtBase(graph, (root / "vocab.txt").read_bytes())
            return
        # Stream the verified, read-only checkpoint to avoid a second 450 MiB copy.
        from mini_cpu import MiniCPU
        with (root / "model_state.pdparams").open("rb") as stream:
            self.base = MiniCPU(stream, (root / "vocab.txt").read_bytes(),
                                json.loads((root / "config.json").read_text()))

    def names(self, text):
        with self.han_lock:
            doc = self.han(text, tasks="ner/msra")
        positions = []
        cursor = 0
        for token in doc["tok/fine"]:
            start = text.find(token, cursor)
            if start < 0 or text[cursor:start].strip():
                return  # Normalization changed offsets. Never guess.
            cursor = start + len(token)
            positions.append((start, cursor))
        for _, label, a, b in doc["ner/msra"]:
            if label in {"PERSON", "LOCATION", "ORGANIZATION"} and 0 <= a < b <= len(positions):
                yield positions[a][0], positions[b-1][1], label, "hanlp2", None

    def _base_rows(self, prompt, label, text):
        for a, b, score in self.base._spans(prompt, text):
            yield a, b, label, "uie-base", score

    def heads(self, text):
        yield "names", self.names(text)
        # Avoid two extra Base passes on windows without date/currency cues.
        for prompt, label, cue in (
            ("组织机构名", "ORGANIZATION", "."),
            ("时间", "TIME", "[年月日时点周昨今明早晚晨午天:：]"),
            ("金额", "MONEY", "[元币镑块￥¥$€]"),
        ):
            if re.search(cue, text):
                yield label, self._base_rows(prompt, label, text)

    def window(self, text):
        for _, candidates in self.heads(text):
            yield from candidates

    def local_hints(self, text):
        """A short-document model head is atomic, not a dependency of another head."""
        key = hashlib.sha256(text.encode("utf-8")).digest()
        if len(text) > 80 or key in self.cache:
            return {"schema": 1, "rows": self.propose(text)}
        rows, failed = {}, []
        for head, candidates in self.heads(text):
            try:
                # Commit only after the head exhausts, never its pre-error prefix.
                offered = list(candidates)
            except Exception:
                failed.append(head)
                continue
            for a, b, label, engine, score in offered:
                if 0 <= a < b <= len(text) and b - a <= 48:
                    rows[(a, b, label, engine)] = dict(start=a, end=b, label=label, engine=engine, score=score)
        ordered = sorted(rows.values(), key=lambda r: (r["start"], -r["end"]))[:96]
        if not failed:
            self.cache[key] = ordered
            if len(self.cache) > 256:
                self.cache.popitem(last=False)
        result = {"schema": 1, "rows": [dict(r, surface=text[r["start"]:r["end"]]) for r in ordered]}
        if failed:
            result["incompleteHeads"] = failed
        return result

    def propose(self, text):
        # The process owns one immutable model set. Cache offsets only, never source text.
        key = hashlib.sha256(text.encode("utf-8")).digest()
        if key in self.cache:
            self.cache.move_to_end(key)
            return [dict(row, surface=text[row["start"]:row["end"]]) for row in self.cache[key]]
        rows = {}
        offset = 0
        while offset < len(text):
            stop = min(len(text), offset + 220)
            if stop < len(text):
                stop = next((i for i in range(stop, offset+110, -1)
                             if text[i-1] in "。！？；，\n"), stop)
            part = text[offset:stop]
            if part.strip():
                # Base runs three encoder passes. Reserve it for short inputs only.
                infer = self.window if len(text) <= 80 else self.names
                for a, b, label, engine, score in infer(part):
                    if not 0 <= a < b <= len(part) or b-a > 48:
                        continue
                    if (offset and a == 0 and text[offset-1] not in "。！？；，\n") or (
                            stop < len(text) and b == len(part) and part[-1] not in "。！？；，\n"):
                        continue
                    row = dict(start=offset+a, end=offset+b, label=label, engine=engine,
                               score=score)
                    rows[(offset+a, offset+b, label, engine)] = row
            if offset + len(part) >= len(text):
                break
            offset = stop if part[-1] in "。！？；，\n" else stop - 50
        ordered = sorted(rows.values(), key=lambda r: (r["start"], -r["end"]))[:96]
        self.cache[key] = ordered
        if len(self.cache) > 256:
            self.cache.popitem(last=False)
        return [dict(row, surface=text[row["start"]:row["end"]]) for row in ordered]
