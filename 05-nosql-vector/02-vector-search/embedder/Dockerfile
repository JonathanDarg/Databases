# A tiny local embedding service: no API key, nothing leaves your machine.
# Model: sentence-transformers/all-MiniLM-L6-v2 (384 dimensions, English, Apache 2.0)
FROM python:3.12-slim
RUN pip install --no-cache-dir "onnxruntime>=1.20,<2" "tokenizers>=0.20,<1" "numpy>=2,<3"
WORKDIR /app
ADD --chmod=644 https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/onnx/model.onnx model.onnx
ADD --chmod=644 https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/tokenizer.json tokenizer.json
COPY server.py .
USER nobody
EXPOSE 8090
CMD ["python", "server.py"]
