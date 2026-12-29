"""Run identical tokenized inputs without padding short words to document length."""
def bind(ranker):
    torch, tokenizer, model = ranker.torch, ranker.tok, ranker.mod

    @torch.inference_mode()
    def embed(values):
        # No source or embeddings survive this call. Input order only changes
        # for inference, never for semantic scoring or tie resolution.
        unique = list(dict.fromkeys(values))
        lookup = {text: i for i, text in enumerate(unique)}
        inputs = tokenizer(unique, truncation=True, max_length=384)
        fields = list(inputs.keys())
        order = sorted(range(len(unique)), key=lambda i: (len(inputs["input_ids"][i]), i))
        rows = [None] * len(unique)
        for start in range(0,len(order),24):
            indices = order[start:start+24]
            items = [{field: inputs[field][i] for field in fields} for i in indices]
            batch = tokenizer.pad(items, padding=True, return_tensors="pt")
            v = model(**batch).last_hidden_state[:,0,:]
            for i, row in zip(indices, torch.nn.functional.normalize(v,dim=-1)):
                rows[i] = row
        return torch.stack([rows[lookup[text]] for text in values])

    return embed
