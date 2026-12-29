"""Optional local CPU service. It proposes source-aligned spans, not labels ready to save."""
import hashlib
import json
import math
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

MINI_DIGESTS = {
    "model_state.pdparams": "ebbd5326c8d3160ff7b7ba977547be0f55269664b51af3abf9e1474318c270e9",
    "config.json": "08230643c5a3fcf8278482b24de5dbb35631ad8c855d5021ee3ddc5d7734f7bf",
    "vocab.txt": "8b99e7ded859fe015d33329c4a6d75cfba7784cfe8d82db7551fbf481f262fbb",
    "special_tokens_map.json": "303df45a03609e4ead04bc3dc1536d0ab19b5358db685b6f3da123d05ec200e3",
    "tokenizer_config.json": "514e28fd3eac186a14b3a79589565670073c72ab6a513632c494dfe394980cac",
}
def smark_env(name):
    return os.getenv('SMARK_' + name, os.getenv('SEMANOTE_' + name))

MAX_BODY, MAX_TEXT = 8192, 1280 if smark_env("DUAL_NLP") == "1" else 480


def local_model(model_dir):
    # Check the same checkpoint bytes that will be deserialized, never a request path.
    assets = {}
    for name, expected in MINI_DIGESTS.items():
        data = (model_dir / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Unverified UIE Mini file: " + name)
        assets[name] = data
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    from mini_cpu import MiniCPU

    return MiniCPU(assets["model_state.pdparams"], assets["vocab.txt"], json.loads(assets["config.json"]))


def candidates(model,text):
    if hasattr(model, "propose"):
        return {"schema": 1, "rows": model.propose(text)}
    result = model.extract(text)
    rows=[]
    for prompt,label in (("时间","TIME"),("金额","MONEY")):
        for item in result.get(prompt, []):
            start,end=item.get("start"),item.get("end")
            score=item.get("probability")
            if type(start) is not int or type(end) is not int or not 0<=start<end<=len(text) or end-start>48:
                continue
            surface=text[start:end]
            if surface!=item.get("text") or not isinstance(score,(float,int)) or not math.isfinite(score):
                continue
            rows.append({"start":start,"end":end,"label":label,"surface":surface,"score":float(score)})
    return {"schema":1,"rows":sorted(rows,key=lambda r:(r["start"],-r["end"],r["label"]))[:64]}


def analyze_local(model, text, analysis):
    if analysis == "ner-independent" and hasattr(model, "local_hints"):
        return model.local_hints(text)
    if analysis == "spelling":
        engine = getattr(model, "spelling", None)
        return {"schema": 1, "rows": [], "edits": engine.propose(text) if engine else []}
    if analysis == "opinion" and hasattr(model, "base"):
        from schema_probe import polarity
        answer = polarity(model.base, text) if len(text) <= 80 else None
        return {"schema": 1, "rows": [], "opinion": answer}
    if analysis == "syntax" and hasattr(model, "han"):
        from structure import analyze
        return {"schema": 1, "rows": [], "frames": analyze(model, text)}
    return candidates(model, text)


def request_text(data):
    value=json.loads(data.decode("utf-8","strict"))
    if not isinstance(value,dict) or set(value)!={"text"}:
        raise ValueError("request must contain just the source text")
    text=value["text"]
    if not isinstance(text,str) or not text.strip() or len(text)>MAX_TEXT:
        raise ValueError("invalid source length")
    text.encode("utf-8","strict")
    return text


def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument("--model-dir",type=Path,required=True,help="verified local UIE Mini weights")
    parser.add_argument("--keyword-model-dir",type=Path,default=Path("/app/keyword-model"))
    parser.add_argument("--stdin",action="store_true",help="one JSON request, one response; for offline verification")
    args=parser.parse_args()
    if args.stdin:
        data=sys.stdin.buffer.read(MAX_BODY+1)
        if not 0<len(data)<=MAX_BODY: raise ValueError("invalid body")
        text=request_text(data)
        print(json.dumps(candidates(local_model(args.model_dir.resolve(strict=True)),text),ensure_ascii=False))
        return

    if smark_env("DUAL_NLP") == "1":
        from dual import Dual
        spelling = None
        if smark_env("CSC_DIR"):
            import torch
            from spelling import Spelling
            torch.set_num_threads(1)
            spelling = Spelling(smark_env("CSC_DIR"), compact=smark_env("CSC_COMPACT") == "1")
        model = Dual(args.model_dir.resolve(strict=True))
        if spelling is not None:
            model.spelling = spelling
    else:
        model=local_model(args.model_dir.resolve(strict=True))
    # The admission gate still rejects concurrent requests. Do not create a
    # fresh set of thread-local tensor workspaces for every HTTP connection.
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="extraction")
    executor.submit(candidates, model, "9月3日的安排。").result()
    gate=Lock()
    keyword_server = None
    if smark_env("KEYWORDS_SHARED") == "1" and hasattr(model, "han") and hasattr(model, "han_lock"):
        from threading import Thread
        from keyword_worker import open_worker
        keyword_server = open_worker(model.han,model.han_lock,args.keyword_model_dir.resolve(strict=True))
        Thread(target=keyword_server.serve_forever,daemon=True).start()


    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(3)
            return super().setup()

        def log_message(self,*_args):
            pass

        def reply(self,status,result):
            body=json.dumps(result,ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(body)))
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            if self.path!="/v1/hints":
                return self.reply(404,{"error":"notFound"})
            if self.headers.get("Host")!="127.0.0.1:8089" or self.headers.get("Origin") is not None or self.headers.get_content_type()!="application/json":
                return self.reply(400,{"error":"invalidRequest"})
            try:
                size=int(self.headers.get("Content-Length","0"))
                if not 0<size<=MAX_BODY: raise ValueError("invalid body")
                text=request_text(self.rfile.read(size))
            except (ValueError,TimeoutError):
                return self.reply(400,{"error":"invalidRequest"})
            if not gate.acquire(blocking=False):
                return self.reply(503,{"error":"busy"})
            try:
                analysis = self.headers.get("X-Smark-Local")
                result = executor.submit(analyze_local, model, text, analysis).result()
            except Exception:
                return self.reply(503,{"error":"unavailable"})
            finally:
                gate.release()
            # The interactive client may already have proceeded with the Java fallback.
            # A completed inference remains available for a later request.
            try:
                return self.reply(200,result)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                return

    with executor, ThreadingHTTPServer(("127.0.0.1",8089),Handler) as server:
        print("Local NLP loopback worker ready",flush=True)
        server.serve_forever()


if __name__=="__main__":
    main()
