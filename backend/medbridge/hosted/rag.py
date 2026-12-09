"""Retrieval for the hosted API: LangChain retriever over a prebuilt FAISS index.

* The 376 MedlinePlus passages (52 pages) are embedded offline with fastembed's ONNX
  all-MiniLM-L6-v2 and committed as `index/index.faiss` + `index/passages.json`
  (see build_index.py). The server never embeds passages and never loads PyTorch.
* At query time only the question is embedded (fastembed, ONNX, CPU). The embedder is loaded
  lazily, so /api/v1/health answers quickly after a Render cold start.
* Ranking is hybrid: FAISS cosine candidates re-ranked with a small keyword score (helps short
  test names such as "TSH" or "eGFR"). If the embedder cannot load, retrieval degrades to
  keyword-only ranking instead of failing.
* `VerifierKB` gives the existing citation verifier (agent/verify.py) the knowledge base
  interface it expects, so the hosted API reuses the same verification rules.
"""

from __future__ import annotations

import json
import logging
import math
import threading
from functools import lru_cache

import numpy as np
from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict

from ..knowledge.store import Chunk, Hit, stem, tokens
from .settings import INDEX_DIR, get_settings

log = logging.getLogger("medbridge.hosted.rag")


class FastEmbedQueryEmbeddings(Embeddings):
    """LangChain Embeddings backed by fastembed (ONNX Runtime). Vectors are L2-normalised."""

    def __init__(self, model_name: str, cache_dir: str | None = None):
        self.model_name = model_name
        self.cache_dir = cache_dir
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                from fastembed import TextEmbedding

                self._model = TextEmbedding(self.model_name, cache_dir=self.cache_dir, threads=1)
        return self._model

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def _embed(self, texts: list[str]) -> np.ndarray:
        m = np.asarray(list(self._load().embed(texts, batch_size=32)), dtype=np.float32)
        m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-9
        return m

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts).tolist()

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text])[0].tolist()


class PassageIndex:
    """Prebuilt FAISS index + passage metadata + keyword statistics."""

    def __init__(self, index_dir=INDEX_DIR):
        import faiss

        meta = json.loads((index_dir / "meta.json").read_text(encoding="utf-8"))
        rows = json.loads((index_dir / "passages.json").read_text(encoding="utf-8"))
        self.meta = meta
        self.chunks = [Chunk(r["id"], r["url"], r["title"], r["section"], r["text"]) for r in rows]
        self.faiss = faiss.read_index(str(index_dir / "index.faiss"))
        if self.faiss.ntotal != len(self.chunks):
            raise RuntimeError(f"FAISS index has {self.faiss.ntotal} vectors but {len(self.chunks)} passages")
        self._df: dict[str, int] = {}
        self._head: list[set[str]] = []
        self._body: list[set[str]] = []
        for c in self.chunks:
            head, body = set(tokens(c.title + " " + c.section)), set(tokens(c.text))
            self._head.append(head)
            self._body.append(body)
            for w in head | body:
                self._df[w] = self._df.get(w, 0) + 1
        self.pages = len({c.url for c in self.chunks})

    def keyword(self, q: list[str], i: int) -> float:
        if not q:
            return 0.0
        n = len(self.chunks)
        score = total = 0.0
        for w in set(q):
            idf = math.log(1 + n / (1 + self._df.get(w, 0)))
            total += idf
            if w in self._head[i]:
                score += idf
            elif w in self._body[i]:
                score += 0.6 * idf
        return score / total if total else 0.0


class MedlinePlusRetriever(BaseRetriever):
    """LangChain retriever: FAISS vector candidates + keyword re-rank."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    index: PassageIndex
    embeddings: FastEmbedQueryEmbeddings | None = None
    k: int = 4
    candidates: int = 16

    def search(self, query: str, k: int | None = None) -> list[Hit]:
        k = k or self.k
        q = tokens(query)
        hits: list[Hit] = []
        vec_scores: dict[int, float] = {}
        if self.embeddings is not None:
            try:
                qv = np.asarray([self.embeddings.embed_query(query)], dtype=np.float32)
                sims, ids = self.index.faiss.search(qv, min(self.candidates, len(self.index.chunks)))
                vec_scores = {int(i): float(s) for i, s in zip(ids[0], sims[0]) if i >= 0}
            except Exception as exc:  # model download or runtime failure: keyword only
                log.warning("embedder unavailable, keyword-only retrieval (%s)", exc.__class__.__name__)
                vec_scores = {}
        if vec_scores:
            for i, vec in vec_scores.items():
                kw = self.index.keyword(q, i)
                hits.append(Hit(self.index.chunks[i], 0.65 * vec + 0.35 * kw, vec, kw))
        else:
            for i in range(len(self.index.chunks)):
                kw = self.index.keyword(q, i)
                if kw > 0:
                    # keyword-only scores are scaled so the not-found threshold still means something
                    hits.append(Hit(self.index.chunks[i], 0.25 + 0.6 * kw, 0.0, kw))
        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:k]

    def _get_relevant_documents(self, query: str, *, run_manager: CallbackManagerForRetrieverRun) -> list[Document]:
        return [
            Document(
                page_content=h.chunk.text,
                metadata={"id": h.chunk.id, "url": h.chunk.url, "title": h.chunk.title, "section": h.chunk.section, "score": h.score, "vector": h.vector, "keyword": h.keyword},
            )
            for h in self.search(query)
        ]


def hits_from_documents(docs: list[Document]) -> list[Hit]:
    return [
        Hit(
            Chunk(d.metadata["id"], d.metadata["url"], d.metadata["title"], d.metadata["section"], d.page_content), d.metadata["score"], d.metadata["vector"], d.metadata["keyword"]
        )
        for d in docs
    ]


class VerifierKB:
    """The interface agent/verify.py and agent/writer.py expect from a knowledge base."""

    # Passage sentences are fixed, so their embeddings are kept after first use (at most this many,
    # about 1.5 KB each): the support check then embeds only the answer sentence, not up to 25
    # passage sentences again for every answer sentence that needs the similarity test.
    SENTENCE_CACHE_MAX = 4000

    def __init__(self, index: PassageIndex, embeddings: FastEmbedQueryEmbeddings | None):
        self.index = index
        self.embeddings = embeddings
        self._df = index._df
        self.chunks = index.chunks
        self._sent_vec: dict[str, np.ndarray] = {}
        self._vec_lock = threading.Lock()

    def support(self, sentence: str, chunk_text: str) -> float:
        st = {stem(w) for w in tokens(sentence)}
        if not st:
            return 1.0
        ct = {stem(w) for w in tokens(chunk_text)}
        return sum(1 for w in st if w in ct) / len(st)

    def unknown_terms(self, sentence: str, cited_text: str) -> list[str]:
        cited = {stem(w) for w in tokens(cited_text)}
        out = []
        for w in tokens(sentence):
            if w.isdigit() or stem(w) in cited:
                continue
            if self._df.get(w, 0) == 0 and self._df.get(stem(w), 0) == 0 and not any(k.startswith(stem(w)) for k in self._df if len(stem(w)) >= 5):
                out.append(w)
        return out

    def max_similarity(self, a: str, others: list[str]) -> float:
        if not others or self.embeddings is None:
            return 0.0
        try:
            with self._vec_lock:
                missing = [o for o in dict.fromkeys(others) if o not in self._sent_vec]
            new = np.asarray(self.embeddings.embed_documents([a, *missing]), dtype=np.float32)
            qa = new[0]
            with self._vec_lock:
                for o, v in zip(missing, new[1:]):
                    if len(self._sent_vec) < self.SENTENCE_CACHE_MAX:
                        self._sent_vec[o] = v
                fresh = dict(zip(missing, new[1:]))
                m = np.stack([self._sent_vec.get(o, fresh.get(o)) for o in others])
        except Exception:
            return 0.0
        return float((m @ qa).max())


class RAG:
    def __init__(self):
        s = get_settings()
        self.index = PassageIndex()
        self.embeddings = FastEmbedQueryEmbeddings(s.embed_model, s.fastembed_cache_path) if s.embedder == "fastembed" else None
        if self.embeddings and self.index.meta.get("model") != s.embed_model:
            raise RuntimeError(f"index was built with {self.index.meta.get('model')!r}, not {s.embed_model!r}; rebuild it")
        self.retriever = MedlinePlusRetriever(index=self.index, embeddings=self.embeddings, k=s.retrieval_k)
        self.kb = VerifierKB(self.index, self.embeddings)

    def search(self, query: str) -> list[Hit]:
        return hits_from_documents(self.retriever.invoke(query))

    def warmup(self) -> None:
        if self.embeddings is not None:
            try:
                self.embeddings.embed_query("warm up")
            except Exception as exc:
                log.warning("embedder warmup failed (%s)", exc.__class__.__name__)


_lock = threading.Lock()


@lru_cache
def _rag() -> RAG:
    return RAG()


def get_rag() -> RAG:
    with _lock:
        return _rag()


def rag_ready() -> bool:
    """True when the index files are present and readable (does not load the embedder)."""
    try:
        get_rag()
        return True
    except Exception as exc:
        log.error("RAG index not ready: %s", exc.__class__.__name__)
        return False
