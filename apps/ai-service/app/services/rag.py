"""Qdrant-backed retrieval over the restaurant's current menu."""

import hashlib
import os
import re
import unicodedata
import atexit
from functools import lru_cache
from pathlib import Path
from threading import Lock

from qdrant_client import QdrantClient, models
from sentence_transformers import SentenceTransformer

from app.schemas import ChatbotMenuItem, ChatbotRecommendRequest


DEFAULT_EMBEDDING_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
DEFAULT_COLLECTION = "smartres_menu"
TOP_K = 8
_lock = Lock()
_client: QdrantClient | None = None
_embedded_content: dict[int, tuple[str, list[float]]] = {}


@atexit.register
def _close_qdrant() -> None:
    if _client is not None:
        _client.close()


@lru_cache(maxsize=1)
def _embedder() -> SentenceTransformer:
    return SentenceTransformer(
        os.getenv("EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL),
        local_files_only=True,
    )


def _qdrant() -> QdrantClient:
    global _client
    if _client is None:
        url = os.getenv("QDRANT_URL", "embedded").strip()
        if url == "embedded":
            project_root = Path(__file__).resolve().parents[4]
            storage_path = Path(os.getenv("QDRANT_LOCAL_PATH", str(project_root / ".qdrant")))
            if not storage_path.is_absolute():
                storage_path = project_root / storage_path
            _client = QdrantClient(path=str(storage_path))
        else:
            _client = QdrantClient(url=url, timeout=10)
    return _client


def _document(item: ChatbotMenuItem) -> str:
    return "\n".join(part for part in (
        f"Món: {item.name}", f"Danh mục: {item.category}",
        f"Mô tả: {item.description or ''}", f"Giá cơ bản: {item.price} đồng",
    ) if part)


def _fingerprint(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _normalize(value: str) -> str:
    folded = unicodedata.normalize("NFD", value.casefold())
    folded = "".join(char for char in folded if unicodedata.category(char) != "Mn")
    return re.sub(r"\s+", " ", folded.replace("đ", "d")).strip()


def _ensure_collection(client: QdrantClient) -> None:
    collection = os.getenv("QDRANT_COLLECTION", DEFAULT_COLLECTION)
    if not client.collection_exists(collection):
        client.create_collection(
            collection_name=collection,
            vectors_config=models.VectorParams(size=384, distance=models.Distance.COSINE),
        )


def retrieve_menu(request: ChatbotRecommendRequest, top_k: int = TOP_K) -> list[ChatbotMenuItem]:
    """Upsert changed live menu records, then retrieve semantically relevant ones."""
    if not request.menu:
        return []

    cart_ids = set(request.cart_item_ids)
    candidates = [item for item in request.menu if item.id not in cart_ids]
    if not candidates:
        candidates = request.menu
    client = _qdrant()
    collection = os.getenv("QDRANT_COLLECTION", DEFAULT_COLLECTION)

    with _lock:
        _ensure_collection(client)
        changed: list[tuple[ChatbotMenuItem, str, str]] = []
        for item in candidates:
            content = _document(item)
            fingerprint = _fingerprint(content)
            cached = _embedded_content.get(item.id)
            if cached is None or cached[0] != fingerprint:
                changed.append((item, content, fingerprint))
        if changed:
            vectors = _embedder().encode([content for _, content, _ in changed], normalize_embeddings=True)
            for (item, _content, fingerprint), vector in zip(changed, vectors, strict=True):
                _embedded_content[item.id] = (fingerprint, vector.tolist())

        # Upsert the current menu each request so a Qdrant restart or a second
        # worker cannot leave the process-local embedding cache out of sync.
        client.upsert(
            collection_name=collection,
            points=[
                models.PointStruct(
                    id=item.id,
                    vector=_embedded_content[item.id][1],
                    payload={"menu_id": item.id, "document": _document(item), "item": item.model_dump()},
                )
                for item in candidates
            ],
            wait=True,
        )
        stored, _ = client.scroll(
            collection_name=collection,
            limit=1000,
            with_payload=False,
            with_vectors=False,
        )
        current_ids = {item.id for item in candidates}
        stale_ids = [point.id for point in stored if point.id not in current_ids]
        if stale_ids:
            client.delete(
                collection_name=collection,
                points_selector=models.PointIdsList(points=stale_ids),
                wait=True,
            )

        query_vector = _embedder().encode(request.message, normalize_embeddings=True).tolist()
        results = client.query_points(
            collection_name=collection,
            query=query_vector,
            query_filter=models.Filter(must=[models.FieldCondition(
                key="menu_id", match=models.MatchAny(any=[item.id for item in candidates]),
            )]),
            limit=min(top_k, len(candidates)),
            with_payload=True,
        ).points

    by_id = {item.id: item for item in candidates}
    ranked = [by_id[point.id] for point in results if point.id in by_id]
    query_text = _normalize(request.message)
    named = [item for item in candidates if _normalize(item.name) in query_text]
    output: list[ChatbotMenuItem] = []
    seen: set[int] = set()
    for item in [*named, *ranked]:
        if item.id not in seen and len(output) < top_k:
            output.append(item)
            seen.add(item.id)
    return output
