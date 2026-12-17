"""Space-local document catalog, including cached jieba terms for BM25."""

import hashlib
import io
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Form, UploadFile
from pydantic import Field, TypeAdapter

from .knowledge.retriever import tokenize
from .local_json import save
from .p1_router import P1Route, Store, error, get_data_root
from .schemas.workstation import (
    Category,
    Document,
    Library,
    Mount,
    MountRequest,
    Space,
    Strict,
)
from .space_paths import checked_path, directory
from .space_store import SpaceStore

router = APIRouter(prefix="/library", route_class=P1Route)
MAX_SIZE = 16 * 1024**2
EXTENSIONS = {".md", ".markdown", ".txt", ".pdf"}


class Indexed(Document):
    text: str
    tokens: list[str]
    digest: str
    mount_id: str | None = None


class Catalog(Strict):
    mounts: list[Mount] = Field(default_factory=list)
    items: list[Indexed] = Field(default_factory=list)


def catalog_path(root, space):
    folder = directory(checked_path(root, ("library", space)), create=True)
    return checked_path(folder, ("index.json",))


def load_catalog(root, space):
    path = catalog_path(root, space)
    return (
        Catalog.model_validate_json(path.read_bytes()) if path.exists() else Catalog()
    )


def reference_text(root, space: Space, question: str) -> str:
    """Resolve explicit @library:<id> mentions from this space's index only."""
    ids = set(re.findall(r"@library:([0-9a-f]{32})(?![0-9a-f])", question))
    if not ids:
        return ""
    references = []
    remaining = 24000
    for doc in load_catalog(root, space).items:
        if doc.id in ids:
            excerpt = f"[{doc.id}] {doc.title}\n{doc.text}"[:remaining]
            references.append(excerpt)
            remaining -= len(excerpt)
            if not remaining:
                break
    return "\n\n".join(references)


def extract(raw, ext):
    if ext == ".pdf":
        try:
            from pypdf import PdfReader

            return "\n".join(
                page.extract_text() or "" for page in PdfReader(io.BytesIO(raw)).pages
            )
        except ImportError as exc:
            from .p1_router import ConfigurationError

            raise ConfigurationError("Install pypdf for PDF indexing.") from exc
        except Exception as exc:
            raise ValueError("Unreadable PDF") from exc
    return raw.decode("utf-8-sig")


def index(path, raw, title, **metadata):
    ext = path.suffix.lower()
    if ext not in EXTENSIONS or len(raw) > MAX_SIZE:
        raise ValueError("Unsupported document")
    text = extract(raw, ext)
    return Indexed(
        title=title,
        file_path=str(path),
        file_ext=ext,
        size_bytes=len(raw),
        digest=hashlib.sha256(raw).hexdigest(),
        text=text,
        tokens=tokenize(title + " " + text),
        **metadata,
    )


def scan(catalog, mount):
    base = directory(Path(mount.path))
    old = {d.file_path: d for d in catalog.items if d.mount_id == mount.id}
    keep = [d for d in catalog.items if d.mount_id != mount.id]

    def fail(exc):
        raise ValueError("Unreadable directory") from exc

    try:
        for folder, dirs, files in os.walk(base, onerror=fail):
            parent = directory(Path(folder))
            dirs[:] = [
                d
                for d in dirs
                if not d.startswith(".")
                and not (parent / d).is_symlink()
                and not getattr(parent / d, "is_junction", lambda: False)()
            ]
            for name in files:
                if name.startswith(".") or Path(name).suffix.lower() not in EXTENSIONS:
                    continue
                path = checked_path(parent, (name,))
                stat = path.stat()
                if stat.st_size > MAX_SIZE:
                    raise ValueError("Document too large")
                raw = path.read_bytes()
                prior = old.get(str(path))
                stamp = datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat()
                if prior and prior.digest == hashlib.sha256(raw).hexdigest():
                    keep.append(prior.model_copy(update={"updated_at": stamp}))
                else:
                    keep.append(
                        index(
                            path,
                            raw,
                            name,
                            id=prior.id if prior else uuid4().hex,
                            category="mount",
                            mount_id=mount.id,
                            updated_at=stamp,
                        )
                    )
    except OSError as exc:
        fail(exc)
    catalog.items = keep


@router.get("")
def library(
    store: Store, space: Space, category: Category | Literal["all"] = "all"
) -> Library:
    catalog = load_catalog(store.data_root, space)
    return Library(
        mounts=catalog.mounts,
        items=[d for d in catalog.items if category in ("all", d.category)],
    )


@router.post("/mounts", status_code=201)
def add_mount(store: Store, body: MountRequest) -> Mount:
    path = directory(Path(body.path))
    if path.is_relative_to(store.data_root) or store.data_root.is_relative_to(path):
        raise ValueError("Mount overlaps private storage")
    with store._locked():
        catalog = load_catalog(store.data_root, body.space)
        mount = next((m for m in catalog.mounts if Path(m.path) == path), None)
        if not mount:
            mount = Mount(id=uuid4().hex, path=str(path), space=body.space)
            catalog.mounts.append(mount)
        scan(catalog, mount)
        save(catalog_path(store.data_root, body.space), catalog.model_dump())
        return mount


@router.post("/mounts/{mount_id}/reindex")
def reindex(store: Store, mount_id: str, space: Space) -> Mount:
    with store._locked():
        catalog = load_catalog(store.data_root, space)
        mount = next((m for m in catalog.mounts if m.id == mount_id), None)
        if not mount:
            return error(404, "not_found", "Mount not found in this space.")
        try:
            scan(catalog, mount)
        except ValueError:
            return error(400, "invalid_value", "Check the mounted directory and document formats.")
        save(catalog_path(store.data_root, space), catalog.model_dump())
        return mount


def deposit(store, space, title, raw, ext, category, agent_id=None):
    with store._locked():
        path = catalog_path(store.data_root, space)
        catalog = load_catalog(store.data_root, space)
        key = uuid4().hex
        dest = checked_path(path.parent, (key + ext,))
        doc = index(
            dest,
            raw,
            title,
            id=key,
            category=category,
            agent_id=agent_id,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        catalog.items.append(doc)
        with dest.open("xb") as stream:
            try:
                stream.write(raw)
            except OSError:
                stream.close()
                dest.unlink(missing_ok=True)
                raise
        try:
            save(path, catalog.model_dump())
        except Exception:
            dest.unlink(missing_ok=True)
            raise
        return doc


@router.post("/upload", status_code=201)
def upload(store: Store, file: UploadFile, space: Annotated[Space, Form()]) -> Document:
    name = file.filename or ""
    if not name or "/" in name or "\\" in name:
        return error(400, "invalid_value", "Provide a filename without directories.")
    ext = Path(name).suffix.lower()
    if ext not in EXTENSIONS:
        return error(400, "invalid_value", "Upload Markdown, TXT or PDF files.")
    raw = file.file.read(MAX_SIZE + 1)
    if not raw:
        return error(400, "invalid_value", "The uploaded file is empty.")
    if len(raw) > MAX_SIZE:
        return error(413, "file_too_large", "Upload files up to 16 MiB.")
    return deposit(store, space, name, raw, ext, "upload")


def save_agent_artifact(
    space: Space, title: str, content: str, agent_id: str
) -> Document:
    space = TypeAdapter(Space).validate_python(space)
    root = directory(get_data_root(), create=True)
    store = SpaceStore(root, (root.parent,))
    doc = deposit(store, space, title, content.encode(), ".md", "artifact", agent_id)
    return Document.model_validate(doc.model_dump(include=set(Document.model_fields)))
