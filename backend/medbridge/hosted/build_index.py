"""Build the committed FAISS index offline, or download the query model at deploy time.

    python -m medbridge.hosted.build_index            # rebuild index/ from data/corpus/medlineplus.jsonl
    python -m medbridge.hosted.build_index --fetch-model   # only download the ONNX query model (Render build step)

The server only loads the result. Passages and the query use the same fastembed model, which is
recorded in index/meta.json and checked at startup.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys

import numpy as np

from .settings import INDEX_DIR, get_settings


def fetch_model() -> None:
    from .rag import FastEmbedQueryEmbeddings

    s = get_settings()
    v = FastEmbedQueryEmbeddings(s.embed_model, s.fastembed_cache_path).embed_query("ready")
    print(f"query model ready: {s.embed_model} ({len(v)} dims) in {s.fastembed_cache_path}")


def build() -> None:
    import faiss

    from ..knowledge.store import load_chunks
    from .rag import FastEmbedQueryEmbeddings

    s = get_settings()
    chunks = load_chunks()
    emb = FastEmbedQueryEmbeddings(s.embed_model, s.fastembed_cache_path)
    m = np.asarray(emb.embed_documents([f"{c.title}. {c.section}. {c.text}" for c in chunks]), dtype=np.float32)
    index = faiss.IndexFlatIP(m.shape[1])
    index.add(m)
    INDEX_DIR.mkdir(parents=True, exist_ok=True)
    faiss.write_index(index, str(INDEX_DIR / "index.faiss"))
    rows = [{"id": c.id, "url": c.url, "title": c.title, "section": c.section, "text": c.text} for c in chunks]
    (INDEX_DIR / "passages.json").write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf-8")
    h = hashlib.sha1()
    for c in chunks:
        h.update(c.id.encode() + c.text.encode())
    meta = {
        "model": s.embed_model,
        "dims": int(m.shape[1]),
        "passages": len(chunks),
        "pages": len({c.url for c in chunks}),
        "corpus_sha1": h.hexdigest()[:12],
        "metric": "inner product on L2-normalised vectors (cosine)",
        "source": "data/corpus/medlineplus.jsonl (MedlinePlus pages cached by scripts/fetch_medlineplus.py)",
    }
    (INDEX_DIR / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(meta))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fetch-model", action="store_true")
    a = ap.parse_args(argv)
    fetch_model() if a.fetch_model else build()
    return 0


if __name__ == "__main__":
    sys.exit(main())
