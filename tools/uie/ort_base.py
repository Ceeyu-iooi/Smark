"""Optional CPU runtime for the offline, digest-pinned UIE Base export."""
import hashlib
from pathlib import Path

import numpy as np
from tokenizers import BertWordPieceTokenizer

from mini_cpu import MiniCPU

GRAPH_DIGEST = "023abe3ce5bb0a9eb3ecdf6edbfd0da689c6907ad2e3f5dd0846ec784acb52d7"
VOCAB_DIGEST = "8b99e7ded859fe015d33329c4a6d75cfba7784cfe8d82db7551fbf481f262fbb"


class OrtBase(MiniCPU):
    """Reuse the same span decoder. Never load the original checkpoint here."""

    def __init__(self, path, vocab):
        if hashlib.sha256(vocab).hexdigest() != VOCAB_DIGEST:
            raise ValueError("Unexpected UIE vocabulary")
        digest = hashlib.sha256()
        with Path(path).open("rb") as f:
            while chunk := f.read(1024*1024):
                digest.update(chunk)
        if digest.hexdigest() != GRAPH_DIGEST:
            raise ValueError("Unexpected UIE graph")
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
        tokens = vocab.decode("utf-8").splitlines()
        self.tokenizer = BertWordPieceTokenizer({word: i for i, word in enumerate(tokens)}, lowercase=True)

    def _predict(self, pair):
        n = len(pair.ids)
        if not 0 < n <= 256 or any(v != 1 for v in pair.attention_mask):
            raise ValueError("Expected one unpadded UIE pair")
        starts, ends = self.session.run(None, {
            "word": np.asarray(pair.ids, dtype=np.int64),
            "position": np.arange(n, dtype=np.int64),
            "token_type": np.asarray(pair.type_ids, dtype=np.int64),
        })
        if any(x.shape != (n, 1) or not np.isfinite(x).all() for x in (starts, ends)):
            raise ValueError("Invalid UIE output")
        return starts[:, 0], ends[:, 0]
