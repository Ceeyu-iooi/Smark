"""Isolated loopback prototype: locally re-rank, never produce model-generated text."""
from concurrent.futures import Future, ThreadPoolExecutor, TimeoutError as FutureTimeout
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import BoundedSemaphore, Lock
import frozen_rank as rank
from packed_embed import bind

han = None
han_lock = None
gate = Lock()
queue_enabled = True
slots = BoundedSemaphore(4)
coalesce = True
request_slots = BoundedSemaphore(12)
flight_lock = Lock()
flights = {}
# Keep ranker tensor allocations on one reusable thread. Only the current
# gate holder submits; the executor cannot build an unbounded request queue.
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="keywords")

def compute(body):
    if queue_enabled and not slots.acquire(blocking=False):
        return 503, {"error":"busy"}
    try:
        locked = gate.acquire(timeout=1.2) if queue_enabled else gate.acquire(blocking=False)
        if not locked:
            return 503, {"error":"busy"}
        try:
            return 200, executor.submit(ranked, body).result()
        except Exception:
            return 503, {"error":"unavailable"}
        finally:
            gate.release()
    finally:
        if queue_enabled:
            slots.release()

def dispatch(body):
    if not coalesce:
        return compute(body)
    if not request_slots.acquire(blocking=False):
        return 503, {"error":"busy"}
    try:
        # Key all ranking inputs, including prior keyword and phrase order.
        # No persistent cache. Active followers do not occupy inference slots.
        key = hashlib.sha256(json.dumps(body,sort_keys=True,separators=(",",":")).encode()).digest()
        with flight_lock:
            existing = flights.get(key)
            if existing is None:
                flights[key] = Future()
                existing = flights[key]
                leader = True
            else:
                leader = False
        if not leader:
            try:
                return existing.result(timeout=2.25)
            except FutureTimeout:
                return 503, {"error":"busy"}
        try:
            result = compute(body)
            existing.set_result(result)
            return result
        finally:
            with flight_lock:
                del flights[key]
    finally:
        request_slots.release()


def exact_tokens(text, words):
    result, cursor = [], 0
    for word in words:
        while cursor < len(text) and text[cursor].isspace():
            cursor += 1
        if not text.startswith(word, cursor):
            return []
        result.append([cursor, cursor + len(word), word])
        cursor += len(word)
    return result if not text[cursor:].strip() else []

def ranked(d):
    text = d["text"]
    # Frozen whole-document ranker truncates at 384 tokens. Until a distinct
    # long-text strategy is validated, leave its old results unchanged.
    if len(rank.tok(text, verbose=False)["input_ids"]) > 384:
        return {"schema":1,"state":"long"}
    with han_lock:
        output = han(text,tasks=["tok/fine","tok/coarse"])
    for key in ("fine","coarse"):
        d[key] = exact_tokens(text,output["tok/"+key])
    if not (d["fine"] and d["coarse"]):
        return {"schema":1,"state":"alignment"}
    return {"schema":1,"state":"ranked","words":rank.run(d)["protected"]}

class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(3)
        super().setup()
    def log_message(self, *_):
        pass
    def do_POST(self):
        if self.path != "/v1/keywords" or self.headers.get("Host") != "127.0.0.1:8091" or self.headers.get("Origin") is not None or self.headers.get_content_type() != "application/json":
            return self.reply(400, {"error":"invalidRequest"})
        try:
            size = int(self.headers.get("Content-Length","0"))
            if not 0 < size <= 16000:
                raise ValueError()
            body = json.loads(self.rfile.read(size).decode("utf-8","strict"))
            if set(body) != {"text","raw","top","phrase"}:
                raise ValueError()
            text = body["text"]
            if not isinstance(text,str) or not text.strip() or len(text)>1280:
                raise ValueError()
            text.encode("utf-8","strict")
            for k,limit in (("raw",15),("top",5),("phrase",20)):
                if not isinstance(body[k],list) or len(body[k])>limit or any(not isinstance(w,str) or not w or len(w)>1280 for w in body[k]):
                    raise ValueError()
        except (TypeError, ValueError, TimeoutError):
            return self.reply(400, {"error":"invalidRequest"})
        return self.reply(*dispatch(body))
    def reply(self, status, value):
        body = json.dumps(value,ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(body)))
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):
            pass

def open_worker(model, lock, asset_root):
    global han, han_lock
    from keyword_assets import DIGESTS
    for filename,digest in DIGESTS.items():
        with (asset_root / filename).open("rb") as stream:
            if hashlib.file_digest(stream,"sha256").hexdigest()!=digest:
                raise ValueError("Unverified keyword model asset")
    rank.load_assets(str(asset_root))
    rank.embed=bind(rank)
    han, han_lock = model, lock
    return ThreadingHTTPServer(("127.0.0.1",8091),Handler)
