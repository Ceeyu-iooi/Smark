import math
import re
import torch
from transformers import AutoTokenizer, AutoModel
torch.set_num_threads(1)
def load_assets(root):
    global tok, mod
    tok = AutoTokenizer.from_pretrained(root, local_files_only=True, trust_remote_code=False)
    mod = AutoModel.from_pretrained(root, local_files_only=True, use_safetensors=True, trust_remote_code=False).eval()

@torch.inference_mode()
def embed(values):
    h=[]
    for i in range(0,len(values),24):
        x=tok(values[i:i+24],padding=True,truncation=True,max_length=384,return_tensors='pt')
        v=mod(**x).last_hidden_state[:,0,:]
        h.append(torch.nn.functional.normalize(v,dim=-1))
    return torch.cat(h)
def scaled(x):
    return (x-x.mean())/max(float(x.std(unbiased=False)),1.e-5)
def candidates(d):
    src=d['text']; pool={}
    def push(w,a,b):
        if 2<=len(w)<=14 and re.fullmatch(r'[^\W_]+',w) and src[a:b]==w:
            pool.setdefault(w,set()).add((a,b))
    for stream in [d['coarse'],d['fine']]:
        for i,(a,b,w) in enumerate(stream):
            push(w,a,b)
            for j in range(i+1,min(i+3,len(stream))):
                k,e,n=stream[j]
                if k!=b or not re.fullmatch(r'[^\W_]+',n):break
                b=e; w+=n
                push(w,a,b)
    grounded=[]
    for w,spans in pool.items():
        sites=[i for i in range(len(src)) if src.startswith(w,i)]
        if all((a,a+len(w)) in spans for a in sites):grounded.append(w)
    order=lambda w:(w not in d['top'],w not in d['phrase'],w not in d['raw'],-len(pool[w]),min(pool[w])[0],w)
    return sorted(grounded,key=order)[:120],pool
def run(d):
    x,pool=candidates(d)
    if not x:return {k:d['raw'] for k in ['semantic','blend','protected']}
    src=d['text'];sents=list(dict.fromkeys(s.strip() for s in re.split(r'[。！？；\n]+',src) if s.strip()))
    v=embed([src]+sents+x)
    emb=v[len(sents)+1:]
    doc=emb@v[0]
    local=emb@v[1:1+len(sents)].T
    lex=torch.tensor([0.6*(w in d['phrase'])+0.55*(w in d['raw'])+0.55*(w in d['top'])+0.7*math.log(len(pool[w])) for w in x])
    significance=0.7*scaled(doc)+0.3*scaled(torch.topk(local,min(2,len(sents)),dim=1).values.mean(dim=1))
    xy=emb@emb.T
    def select(score):
        picked=[]
        for _ in range(min(5,len(x))):
            eligible=[i for i,p in enumerate(x) if i not in picked and not any(p in x[j] or x[j] in p for j in picked)]
            if not eligible:break
            k=max(eligible,key=lambda i:float(score[i])-(0.36*max(float(xy[i,j]) for j in picked) if picked else 0))
            picked.append(k)
        return [x[i] for i in picked]
    ss=select(significance)
    bb=select(significance+0.65*scaled(lex))
    keep=[w for w in d['top'] if w in x]
    base_order=lambda w:d['top'].index(w)
    keep=sorted(keep,key=base_order)[:3]
    protected=keep+[w for w in bb if w not in keep and not any(w in y or y in w for y in keep)]
    return {k:list(dict.fromkeys(v+d['raw'])) for k,v in [('semantic',ss),('blend',bb),('protected',protected)]}
