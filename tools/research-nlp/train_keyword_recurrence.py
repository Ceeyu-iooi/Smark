"""Offline self-supervised keyword recurrence experiment; no external services."""
import argparse
import csv
import hashlib
import json
import os
import sys
from pathlib import Path
import unicodedata
for env in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[env] = "1"
import numpy as np
import recurrence_prior as prior

STEPS = (1, 2, 4, 8, 12, 20, 32, 48)
RNG_SEED = 64117


def canonical(s):
    return " ".join(unicodedata.normalize("NFKC",s).split())


def doc_key(s):
    return hashlib.sha256(("smark-ds-v1\0"+s).encode()).hexdigest()


def split(s):
    digest = bytes.fromhex(doc_key(s))
    bucket = int.from_bytes(digest[:8],"big") % 100
    return "train" if bucket < 70 else "dev" if bucket < 85 else "test"


def design(text):
    section = text[:2*prior.MAX_WINDOW]
    cut = len(section)//2
    prefix, future = section[:cut], section[cut:]
    # Test/target context never participates in grounding or feature engineering.
    hits = prior.collect(prefix)
    if len(hits) < 5 or len(future) < 8:
        return None
    keys = sorted(hits, key=lambda w:(-hits[w][0],hits[w][1],len(w),w))[:120]
    X = np.array([prior.features(w,hits[w],len(prefix)) for w in keys], dtype=np.float64)
    y = np.array([int(w in future) for w in keys], dtype=np.float64)
    return X, y


def rows_for(path):
    groups = {k:[] for k in ("train","dev","test")}
    seen = set()
    with path.open(encoding="utf-8-sig",newline="") as f:
        reader = csv.reader(f)
        if next(reader,None) != ["案件A","案件B","案件C"]:
            raise ValueError("Unsupported corpus header")
        for row in reader:
            if len(row) != 3:
                raise ValueError("Malformed corpus row")
            for raw in row:
                s = canonical(raw)
                if not s or s in seen:
                    continue
                seen.add(s)
                groups[split(s)].append(s)
    return groups


def results(data, weights=None):
    scores = []
    docs_positive = 0
    for X, y in data:
        ranking = np.arange(len(y)) if weights is None else np.argsort(-(X@weights),kind="stable")
        selected = y[ranking]
        docs_positive += int(any(y))
        pos = np.flatnonzero(selected[:10])
        scores.append([float(selected[:5].mean()),1./(1+pos[0]) if len(pos) else 0.])
    if not scores:
        raise ValueError("No evaluable cases")
    values = np.array(scores)
    return {"documents":len(scores),"eligibleDocuments":docs_positive,
            "precisionAt5":round(float(np.mean(values[:,0])),6),
            "mrrAt10":round(float(np.mean(values[:,1])),6)}, values


def fit(train, dev):
    X = np.vstack([v[0] for v in train]); y = np.concatenate([v[1] for v in train])
    # Each document contributes equal total gradient regardless of candidate count.
    mass = np.concatenate([np.full(len(v[1]),1./(len(train)*len(v[1]))) for v in train])
    w = np.zeros(prior.N_FEATURES)
    history, best_key, selected = [], (-1.,-1.), None
    for step in range(1,max(STEPS)+1):
        p = 1./(1.+np.exp(-np.clip(X@w,-30,30)))
        penalty = .001*w; penalty[0]=0.
        w -= 1.6*((X.T@(mass*(p-y)))+penalty)
        if step in STEPS:
            score,_=results(dev,w)
            history.append({"epoch":step,"dev":score})
            key=(score["precisionAt5"],score["mrrAt10"])
            if key > best_key:
                selected, best_key = (step,w.copy()),key
    return selected,history


def apply_manifest(groups, manifest):
    if manifest.get("splitVersion") != "smark-ds-v1" or manifest.get("unit") != "unique-document":
        raise ValueError("Invalid partition manifest")
    entries = manifest["documents"]
    by_id = {e["id"]: e for e in entries}
    if len(entries) != len(by_id) or sum(map(len,groups.values())) != len(by_id):
        raise ValueError("Manifest/corpus count mismatch")
    result = {part:[] for part in groups}
    for part,docs in groups.items():
        for text in docs:
            e = by_id.get(doc_key(text))
            if not e or e["split"] != part or type(e["eligible"]) is not bool:
                raise ValueError("Manifest/corpus assignment mismatch")
            if e["eligible"]:
                result[part].append(text)
    return result


def evaluate(path, manifest):
    original=rows_for(path)
    groups=apply_manifest(original,manifest)
    def materialize(group):
        return [v for s in groups[group] if (v:=design(s)) is not None]
    train,dev=materialize("train"),materialize("dev")
    if not train or not dev:
        raise ValueError("Missing training/validation groups")
    (epoch,w),trace=fit(train,dev)
    # Only after selecting the checkpoint is the test set materialized and evaluated.
    test=materialize("test")
    b,by_doc=results(test); t,ty_doc=results(test,w)
    # Paired document bootstrap, conditional on this split, not a population guarantee.
    differences=ty_doc-by_doc
    samples=np.random.default_rng(RNG_SEED).choice(len(differences),size=(1000,len(differences)),replace=True)
    ci=np.quantile(np.mean(differences[samples],axis=1),[.025,.975],axis=0).T
    return {"schema":"smark.keyphrase-recurrence.v1","objective":"phrase_recurrence",
            "humanGold":False,"splitPolicy":"smark-ds-v1","splits":{k:len(v) for k,v in groups.items()},
            "preQuarantineSplits":{k:len(v) for k,v in original.items()},
            "quarantinedDocuments":sum(map(len,original.values()))-sum(map(len,groups.values())),
            "trainUsable":len(train),"maxWindow":prior.MAX_WINDOW,"candidateCap":120,
            "baseline":"frequency_then_first_position","epochs":trace,"selectedEpoch":epoch,
            "devBaseline":results(dev)[0],"test":{"baseline":b,"trained":t},
            "paired95":{k:[round(float(z),6) for z in bounds] for k,bounds in zip(("precisionAt5","mrrAt10"),ci)}
    },{"schema":prior.SCHEMA,"weights":w.tolist()}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv",type=Path,required=True)
    parser.add_argument("--output",type=Path,required=True,help="Private new directory under profile")
    args=parser.parse_args()
    out=args.output.resolve()
    source=args.csv.resolve()
    profile=next((p for p in source.parents if p.name.lower()=="profile"),None)
    if profile is None or not out.is_relative_to(profile / "research"):
        parser.error("Output must be inside the corpus profile/research directory")
    if out.exists():
        parser.error("Output exists: use a new directory")
    report,model=evaluate(source,json.load(sys.stdin))
    out.mkdir(parents=True,exist_ok=False)
    for name,data in [("report.json",report),("keyword-head.json",model)]:
        (out/name).write_text(json.dumps(data,indent=2,allow_nan=False)+"\n",encoding="utf-8")
    print(json.dumps({"splits":report["splits"],"test":report["test"],"selectedEpoch":report["selectedEpoch"],"paired95":report["paired95"]}))


if __name__=="__main__":
    main()
