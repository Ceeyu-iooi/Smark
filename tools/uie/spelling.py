"""Experimental MacBERT spelling diagnostics. Opt-in, local verified assets only."""
import hashlib
from pathlib import Path

# shibing624/macbert4csc-base-chinese revision 615e6e09ef9a69ec487bc7c641ec3a311e2c11b9.
DIGESTS = {
    "config.json": "648c8a2b51c12551f94bae19a66c21a59c9bd8aa0ebb99f2a0af7236cdb99daa",
    "vocab.txt": "45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c",
    "model.safetensors": "73df11fd36fb7595aa29fb04182bebe108793357cb577c0bbe35f9ab0a8635e4",
}


def compact_encoder(model):
    """Store only dense encoder kernels as FP16. CPU computation stays FP32."""
    from copy import deepcopy
    import torch

    class PackedLinear(torch.nn.Module):
        def __init__(self, linear):
            super().__init__()
            self.register_buffer("weight", linear.weight.detach().half())
            self.register_buffer("bias", linear.bias.detach())

        def forward(self, x):
            return torch.nn.functional.linear(x, self.weight.float(), self.bias)

    def pack(parent):
        for name, layer in list(parent.named_children()):
            if type(layer) is torch.nn.Linear and layer.bias is not None:
                setattr(parent, name, PackedLinear(layer))
            else:
                pack(layer)

    pack(model.bert.encoder)
    # Detach remaining embeddings, biases and head from the original mmap.
    # deepcopy preserves tied parameters. Do this before loading HanLP/UIE.
    return deepcopy(model).eval()


class Spelling:
    def __init__(self, root, compact=False):
        root = Path(root)
        for name, expected in DIGESTS.items():
            sha = hashlib.sha256()
            with (root / name).open("rb") as f:
                while block := f.read(1024*1024):
                    sha.update(block)
            if sha.hexdigest() != expected:
                raise ValueError("Unexpected spelling asset")
        from transformers import BertConfig, BertForMaskedLM, BertTokenizerFast
        self.tokenizer = BertTokenizerFast(vocab_file=str(root / "vocab.txt"), do_lower_case=True)
        config = BertConfig.from_json_file(str(root / "config.json"))
        self.model = BertForMaskedLM.from_pretrained(
            str(root / "model.safetensors"), config=config, local_files_only=True,
            use_safetensors=True).eval()
        if compact:
            self.model = compact_encoder(self.model)

    def propose(self, text):
        if not 0 < len(text) <= 256:
            return []
        import torch
        inputs = self.tokenizer(text, return_offsets_mapping=True, return_tensors="pt")
        max_len = getattr(self.model.config, "max_position_embeddings", 512)
        if inputs["input_ids"].shape[1] > max_len:
            return []
        offsets = inputs.pop("offset_mapping")[0].tolist()
        with torch.inference_mode():
            logits = self.model(**inputs).logits[0].float()
            top, ids = logits.max(dim=-1)
            confidence = (top - logits.logsumexp(-1)).exp().tolist()
        result = []
        for (a, b), token, score in zip(offsets, ids.tolist(), confidence):
            if b != a+1 or score < .9 or not "\u4e00" <= text[a] <= "\u9fff":
                continue
            value = self.tokenizer.convert_ids_to_tokens(token)
            if len(value) == 1 and "\u4e00" <= value <= "\u9fff" and value != text[a]:
                result.append([a, value, score])
        return result if len(result) <= 8 else []
