"""Local knowledge base: cached MedlinePlus sections in a Chroma vector store.

Embeddings are computed locally with all-MiniLM-L6-v2 (ONNX, CPU). Retrieval is hybrid: the
vector search returns candidates and a small keyword score re-ranks them, which helps with
short lab test names such as "TSH" or "eGFR" that embeddings handle poorly.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import threading
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from ..config import get_settings

_STOP = set(
    "a an and are as at be been but by can could do does for from had has have how i if in into is it its me my of on or our "
    "should so than that the their them then there these they this to was we were what when which who why will with would you your "
    "about after before more most much many any some other such also may might very".split()
)


def tokens(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in _STOP and len(w) > 1]


def stem(w: str) -> str:
    for suf in ("ing", "es", "s"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            return w[: -len(suf)]
    return w


@dataclass
class Chunk:
    id: str
    url: str
    title: str
    section: str
    text: str


@dataclass
class Hit:
    chunk: Chunk
    score: float
    vector: float
    keyword: float


def load_chunks(max_chars: int = 1400) -> list[Chunk]:
    s = get_settings()
    out: list[Chunk] = []
    for line in s.corpus_path.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["section"].lower().startswith(("other names", "references")):
            continue
        buf: list[str] = []
        part = 0
        paras = [p for p in row["text"].split("\n") if p.strip() and not p.startswith("Learn more about laboratory tests")]
        for para in paras:
            if buf and sum(len(b) for b in buf) + len(para) > max_chars:
                out.append(Chunk(f"{row['id']}-{part}", row["url"], row["title"], row["section"], "\n".join(buf)))
                buf, part = [], part + 1
            buf.append(para)
        if buf:
            out.append(Chunk(f"{row['id']}-{part}", row["url"], row["title"], row["section"], "\n".join(buf)))
    return out


class HashEmbedder:
    """Dependency free bag of words hashing embedder. Only for fast unit tests."""

    dim = 768

    def __call__(self, texts: list[str]) -> list[list[float]]:
        vecs = []
        for t in texts:
            v = np.zeros(self.dim, dtype=np.float32)
            toks = tokens(t)
            for tok in toks + [a + "_" + b for a, b in zip(toks, toks[1:])]:
                h = int(hashlib.md5(tok.encode()).hexdigest(), 16)
                v[h % self.dim] += 1.0 if (h >> 8) % 2 else -1.0
            n = np.linalg.norm(v)
            vecs.append((v / n if n else v).tolist())
        return vecs


def make_embedder(kind: str):
    if kind == "hash":
        return HashEmbedder()
    from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2

    ef = ONNXMiniLM_L6_V2(preferred_providers=["CPUExecutionProvider"])
    return lambda texts: [list(map(float, v)) for v in ef(texts)]


class KnowledgeBase:
    def __init__(self, embeddings: str | None = None):
        s = get_settings()
        self.kind = embeddings or s.embeddings
        self.embed = make_embedder(self.kind)
        self.chunks = load_chunks()
        self.by_id = {c.id: c for c in self.chunks}
        self._df: dict[str, int] = {}
        for c in self.chunks:
            for w in set(tokens(c.title + " " + c.section + " " + c.text)):
                self._df[w] = self._df.get(w, 0) + 1
        self._lock = threading.Lock()
        self._collection = self._open_collection()

    def _signature(self) -> str:
        h = hashlib.sha1()
        for c in self.chunks:
            h.update(c.id.encode() + c.text.encode())
        return f"{self.kind}-{h.hexdigest()[:12]}"

    def _open_collection(self):
        import chromadb
        from chromadb.config import Settings as ChromaSettings

        s = get_settings()
        s.index_dir.mkdir(parents=True, exist_ok=True)
        client = chromadb.PersistentClient(path=str(s.index_dir), settings=ChromaSettings(anonymized_telemetry=False))
        name = f"medlineplus-{self._signature()}"
        col = client.get_or_create_collection(name=name, metadata={"hnsw:space": "cosine"})
        if col.count() != len(self.chunks):
            # rebuild: corpus or embedder changed
            for other in client.list_collections():
                oname = other if isinstance(other, str) else other.name
                if oname.startswith("medlineplus-") and oname != name:
                    client.delete_collection(oname)
            if col.count():
                client.delete_collection(name)
                col = client.get_or_create_collection(name=name, metadata={"hnsw:space": "cosine"})
            batch = 64
            for i in range(0, len(self.chunks), batch):
                part = self.chunks[i : i + batch]
                col.add(
                    ids=[c.id for c in part],
                    embeddings=self.embed([f"{c.title}. {c.section}. {c.text}" for c in part]),
                    metadatas=[{"url": c.url, "title": c.title, "section": c.section} for c in part],
                    documents=[c.text for c in part],
                )
        return col

    def _keyword(self, q: list[str], c: Chunk) -> float:
        if not q:
            return 0.0
        head = set(tokens(c.title + " " + c.section))
        body = set(tokens(c.text))
        n = len(self.chunks)
        score = 0.0
        total = 0.0
        for w in set(q):
            idf = math.log(1 + n / (1 + self._df.get(w, 0)))
            total += idf
            if w in head:
                score += idf
            elif w in body:
                score += 0.6 * idf
        return score / total if total else 0.0

    def search(self, query: str, k: int = 4, candidates: int = 16) -> list[Hit]:
        with self._lock:
            res = self._collection.query(query_embeddings=self.embed([query]), n_results=min(candidates, len(self.chunks)))
        q = tokens(query)
        hits = []
        for cid, dist in zip(res["ids"][0], res["distances"][0]):
            c = self.by_id[cid]
            vec = 1.0 - float(dist)
            kw = self._keyword(q, c)
            hits.append(Hit(c, 0.65 * vec + 0.35 * kw, vec, kw))
        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:k]

    def support(self, sentence: str, chunk_text: str) -> float:
        """Share of a sentence's content words that appear in the cited chunk (0..1)."""
        st = {stem(w) for w in tokens(sentence)}
        if not st:
            return 1.0
        ct = {stem(w) for w in tokens(chunk_text)}
        return sum(1 for w in st if w in ct) / len(st)

    def unknown_terms(self, sentence: str, cited_text: str) -> list[str]:
        """Content words that occur in no knowledge base section and not in the cited text."""
        cited = {stem(w) for w in tokens(cited_text)}
        out = []
        for w in tokens(sentence):
            if w.isdigit() or stem(w) in cited:
                continue
            if self._df.get(w, 0) == 0 and self._df.get(stem(w), 0) == 0 and not any(k.startswith(stem(w)) for k in self._df if len(stem(w)) >= 5):
                out.append(w)
        return out

    def max_similarity(self, a: str, others: list[str]) -> float:
        if not others:
            return 0.0
        m = np.array(self.embed([a, *others]), dtype=np.float32)
        m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-9
        return float((m[1:] @ m[0]).max())


@lru_cache
def get_kb(embeddings: str | None = None) -> KnowledgeBase:
    return KnowledgeBase(embeddings)
