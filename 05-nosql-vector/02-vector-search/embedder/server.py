"""POST /embed {"texts": ["..."]}  ->  {"vectors": [[384 floats], ...]}"""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

tokenizer = Tokenizer.from_file("tokenizer.json")
tokenizer.enable_truncation(max_length=256)      # longer text is cut off: why we chunk documents
tokenizer.enable_padding()
session = ort.InferenceSession("model.onnx", providers=["CPUExecutionProvider"])


def embed(texts):
    encoded = tokenizer.encode_batch(texts)
    ids = np.array([e.ids for e in encoded], dtype=np.int64)
    mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
    out = session.run(None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)})[0]
    weights = mask[..., None]
    pooled = (out * weights).sum(axis=1) / weights.sum(axis=1)       # mean pooling over real tokens
    return pooled / np.linalg.norm(pooled, axis=1, keepdims=True)    # length 1


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"ok": True, "model": "all-MiniLM-L6-v2", "dimensions": 384})

    def do_POST(self):
        try:
            texts = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["texts"]
            vectors = []
            for i in range(0, len(texts), 32):
                vectors += embed(texts[i:i + 32]).round(6).tolist()
            self.reply(200, {"vectors": vectors})
        except Exception as error:
            self.reply(400, {"error": str(error)})

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
