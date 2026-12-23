FROM python:3.12-slim-bookworm
WORKDIR /app
COPY dual-requirements.txt ./
RUN python -m pip install --timeout 100 --retries 3 --no-cache-dir -r dual-requirements.txt && python -m pip check
COPY fetch-dual.py ./
RUN python fetch-dual.py && chmod -R a-w /app/models
COPY keyword_assets.py ./
RUN python keyword_assets.py && chmod -R a-w /app/keyword-model
COPY serve.py mini_cpu.py dual.py keyword_worker.py frozen_rank.py packed_embed.py structure.py schema_probe.py ort_base.py spelling.py ./
USER 10001:10001
ENV HOME=/tmp HANLP_HOME=/tmp/hanlp HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 SEMANOTE_DUAL_NLP=1 SEMANOTE_KEYWORDS_SHARED=1
ENTRYPOINT ["python","/app/serve.py","--model-dir","/app/models"]
