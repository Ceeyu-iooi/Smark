"""Offline export only. Convert the pinned UIE Base encoder, embeddings and both heads."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from onnx import TensorProto, helper, numpy_helper

from mini_cpu import MiniCPU


def export(root, destination):
    for name, digest in {
        "model_state.pdparams": "697dee4eac2b525c37faec0d7c28b472e6dbc1b335854eaa8220a5cfbf6c34f8",
        "config.json": "2165fc8dbd8efdec1498dc34d0f5d749bdd9d3b07f212dba3cd9400379c4f1c5",
        "vocab.txt": "8b99e7ded859fe015d33329c4a6d75cfba7784cfe8d82db7551fbf481f262fbb",
    }.items():
        sha = hashlib.sha256()
        with (root / name).open("rb") as f:
            while block := f.read(1024*1024):
                sha.update(block)
        if sha.hexdigest() != digest:
            raise ValueError("Unverified Base asset")
    config = json.loads((root / "config.json").read_text())
    with (root / "model_state.pdparams").open("rb") as stream:
        base = MiniCPU(stream, (root / "vocab.txt").read_bytes(), config)
    nodes, tensors = [], {}

    def node(op, *args, **attrs):
        result = "out" + str(len(nodes))
        for arg in args:
            if arg in base.weights and arg not in tensors:
                tensors[arg] = numpy_helper.from_array(base.weights[arg], arg)
        nodes.append(helper.make_node(op, args, [result], **attrs))
        return result

    def constant(value):
        key = "const" + str(len(tensors))
        arr = np.array(value, dtype=np.float32 if isinstance(value, float) else np.int64)
        tensors[key] = numpy_helper.from_array(arr, key)
        return key

    def norm(x, name):
        return node("LayerNormalization", x, name+".weight", name+".bias",
                    epsilon=config["layer_norm_eps"], axis=-1)

    def linear(x, name):
        return node("Add", node("MatMul", x, name+".weight"), name+".bias")

    # Single unpadded prompt/text pair, same pre-tokenized inputs as MiniCPU.
    inputs = [helper.make_tensor_value_info(k, TensorProto.INT64, ["tokens"])
              for k in ("word", "position", "token_type")]
    x = None
    for kind in ("word", "position", "token_type", "task_type"):
        ids = constant(config["task_id"]) if kind == "task_type" else kind
        emb = node("Gather", "ernie.embeddings."+kind+"_embeddings.weight", ids)
        x = emb if x is None else node("Add", x, emb)
    x = norm(x, "ernie.embeddings.layer_norm")
    heads, hidden = config["num_attention_heads"], config["hidden_size"]
    depth = hidden // heads
    for i in range(config["num_hidden_layers"]):
        layer = f"ernie.encoder.layers.{i}."
        att = layer+"self_attn."
        q, k, v = [
            node("Transpose", node("Reshape", linear(x, att+key+"_proj"),
                                   constant([-1, heads, depth])),
                 perm=[1, 2, 0] if key == "k" else [1, 0, 2])
            for key in "qkv"]
        scores = node("Mul", node("MatMul", q, k), constant(depth**-.5))
        context = node("MatMul", node("Softmax", scores, axis=-1), v)
        flat = node("Reshape", node("Transpose", context, perm=[1, 0, 2]), constant([-1, hidden]))
        x = norm(node("Add", x, linear(flat, att+"out_proj")), layer+"norm1")
        y = linear(x, layer+"linear1")
        erf = node("Erf", node("Div", y, constant(2.**.5)))
        gelu = node("Mul", node("Mul", y, constant(.5)), node("Add", constant(1.), erf))
        x = norm(node("Add", x, linear(gelu, layer+"linear2")), layer+"norm2")
    outputs = [helper.make_tensor_value_info(node("Sigmoid", linear(x, key)),
                                             TensorProto.FLOAT, ["tokens", 1])
               for key in ("linear_start", "linear_end")]
    graph = helper.make_graph(nodes, "uie_base_v11", inputs, outputs, list(tensors.values()))
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
    data = model.SerializeToString(deterministic=True)
    with destination.open("xb") as f:
        f.write(data)
    print(hashlib.sha256(data).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    export(args.root, args.destination)
