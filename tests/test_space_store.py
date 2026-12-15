"""Offline storage tests. No application startup or user data."""
import hashlib
import multiprocessing
import os
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.space_paths import UnsafePathError, checked_path, validate_key, validate_workspace
from app.space_store import (
    PROJECT_MODES, Kind, OwnershipError, Ref, Space, SpaceStore, VersionConflictError,
)

FLOW = Space()
STUDIO = Space("alpha")
PROJECT = Ref(STUDIO, Kind.PROJECT)
GROUP = Ref(STUDIO, Kind.GROUP, group_id="team")
SOUL = Ref(FLOW, Kind.SOUL, "sky")


@pytest.fixture
def store(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    return SpaceStore(tmp_path / "data", work)


def project(store, space=STUDIO):
    return dict(project_id=space.project_id, name="工程", permission_mode="ask",
                workspace_root=str(store.workspace_base[0]), default_manager_bot=None)


@pytest.mark.parametrize("missing", ["scope", "project_id"])
def test_studio_requires_explicit_ownership(store, missing):
    store.write(PROJECT, project(store), expected_etag=None)
    ref = Ref(STUDIO, Kind.BOT, "sky")
    value = dict(id="sky", name="Sky", project_id="alpha", scope="project")
    del value[missing]
    with pytest.raises(OwnershipError):
        store.write(ref, value, expected_etag=None)
    home = location(store, ref).parent
    home.mkdir(parents=True, exist_ok=True)
    (home / "bot.json").write_bytes(b"{}")
    with pytest.raises(OwnershipError):
        store.list_bots(STUDIO)


def test_flow_listing_propagates_root_error(store):
    root = store.data_root / "personal" / "bots"
    root.parent.mkdir(parents=True, exist_ok=True)
    root.touch()
    with pytest.raises(OSError):
        store.list_bots(FLOW)


def group(*bots):
    return dict(group_id="team", project_id="alpha", name="群聊", bot_ids=list(bots))


def location(store, ref):
    return store.data_root.joinpath(*ref.parts)


@pytest.mark.parametrize("bad", ["../.env", "", ".", "..", "a/b", "a\\b", "D:x", "a?", "a*",
                                 "a|", "a>", "a<", 'a"', "a.", "a ", "nul", "CoM1", "LPT9",
                                 "con", "AUX", "PRN", "a" * 65, "a\n", "a\x00"])
def test_bad_keys(store, bad):
    for action in (
        lambda: store.ensure_bot(FLOW, bad, "x"), lambda: Space(bad),
        lambda: Ref(STUDIO, Kind.GROUP, group_id=bad),
        lambda: Ref(FLOW, Kind.TOPIC, "sky", topic=bad),
    ):
        with pytest.raises(UnsafePathError):
            action()
    assert list(store.data_root.iterdir()) == []


def test_ref_shape():
    assert validate_key("a" * 64) == "a" * 64
    for args in [(FLOW, Kind.PROJECT), (FLOW, Kind.GROUP, None, "g"),
                 (STUDIO, Kind.PROJECT, "bot"), (FLOW, Kind.SOUL, "sky", None, "extra"),
                 (FLOW, "unknown"), (FLOW, Kind.TOPIC, "sky")]:
        with pytest.raises(ValueError):
            Ref(*args)


def test_workspace_bounds(store, tmp_path):
    base = store.workspace_base[0]
    sibling = tmp_path / "work2"
    sibling.mkdir()
    assert validate_workspace(sibling, [base, sibling]) == sibling.resolve()
    assert SpaceStore(store.data_root, [base, sibling]).workspace_base == (base, sibling)
    for path in [sibling, base / ".." / "work", base / "missing", Path("relative"),
                 Path("D:work"), Path(r"\\server\share"), Path(r"\\?\D:\test"), Path(r"\\.\D:")]:
        with pytest.raises(UnsafePathError):
            validate_workspace(path, base)
    for path in (tmp_path, store.data_root):
        with pytest.raises(UnsafePathError):
            validate_workspace(path, tmp_path, data_root=store.data_root)
    with pytest.raises(UnsafePathError):
        checked_path(base, ("..", "work"))
    with pytest.raises(UnsafePathError):
        validate_workspace(base, [])


@pytest.mark.skipif(os.name != "nt", reason="Windows drive semantics")
def test_windows_drives(store):
    root = store.workspace_base[0]
    mixed = Path(root.drive.swapcase() + "/" + "\\".join(root.parts[1:]))
    assert validate_workspace(mixed, root) == root
    other = next((Path(f"{letter}:/") for letter in "CDE" if f"{letter}:" != root.drive.upper()
                  and Path(f"{letter}:/").is_dir()), None)
    if other is None:
        pytest.skip("second local drive unavailable")
    with pytest.raises(UnsafePathError):
        validate_workspace(root, other)
    assert validate_workspace(root, [other, root]) == root
    multi = SpaceStore(store.data_root, [other, root])
    multi.write(PROJECT, project(store), expected_etag=None)
    assert multi.list_projects() == ["alpha"]


def test_hardlink_and_corrupt_seed(store, tmp_path):
    target = tmp_path / "sentinel"
    target.write_bytes(b"untouched")
    store.ensure_bot(FLOW, "sky", "助手")
    path = location(store, SOUL)
    path.unlink()
    path.hardlink_to(target)
    with pytest.raises(UnsafePathError):
        store.read(SOUL)
    with pytest.raises(UnsafePathError):
        store.ensure_bot(FLOW, "sky", "助手")
    assert target.read_bytes() == b"untouched"
    path.unlink()
    path.write_bytes(b"\xff")
    with pytest.raises(OwnershipError):
        store.ensure_bot(FLOW, "sky", "助手")
    assert path.read_bytes() == b"\xff"


def test_lock_link_rejected(store, tmp_path):
    target = tmp_path / "sentinel"
    target.write_bytes(b"untouched")
    (store.data_root / ".space.lock").hardlink_to(target)
    with pytest.raises(UnsafePathError):
        store.list_projects()
    assert target.read_bytes() == b"untouched"


@pytest.mark.skipif(os.name != "nt", reason="Windows case folding")
def test_topic_alias(store):
    store.ensure_bot(FLOW, "sky", "助手")
    ref = Ref(FLOW, Kind.TOPIC, "sky", topic="Notes")
    tag = store.write(ref, "原文", expected_etag=None)
    with pytest.raises(UnsafePathError):
        store.write(Ref(FLOW, Kind.TOPIC, "sky", topic="notes"), "覆盖", expected_etag=tag)
    assert store.read(ref).value == "原文"


def test_isolation_and_lists(store):
    flat = store.data_root / "projects" / "old.json"
    flat.parent.mkdir()
    flat.write_bytes(b"untouched")
    spaces = [FLOW, STUDIO, Space("beta")]
    for i, space in enumerate(spaces):
        if space.project_id:
            store.write(Ref(space, Kind.PROJECT), project(store, space), expected_etag=None)
        assert store.list_bots(space) == []
        store.ensure_bot(space, "sky", f"助手{i}")
        store.write(Ref(space, Kind.TOPIC, "sky", topic=f"话题{i}"), "内容", expected_etag=None)
    store.write(GROUP, group("sky"), expected_etag=None)
    for parent in [flat.parent, location(store, GROUP).parent.parent,
                   location(store, SOUL).parent.parent, location(store, SOUL).parent / "memory"]:
        for filename in (".space.lock", ".tmp.md", ".space-incomplete"):
            (parent / filename).touch()
    assert store.list_projects() == ["alpha", "beta"]
    assert store.list_groups("alpha") == ["team"]
    assert store.list_groups("beta") == []
    for i, space in enumerate(spaces):
        assert store.list_bots(space) == ["sky"]
        assert store.list_memory_topics(space, "sky") == [f"话题{i}"]
        ref = Ref(space, Kind.SOUL, "sky")
        assert store.read(ref).value == f"# 助手{i}\n"
        assert location(store, ref).read_bytes() == f"# 助手{i}\n".encode()
    missing = Ref(STUDIO, Kind.SOUL, "sky")
    location(store, missing).unlink()
    with pytest.raises(FileNotFoundError):
        store.read(missing)
    assert store.read(SOUL).value == "# 助手0\n"
    assert flat.read_bytes() == b"untouched"


def test_project_and_group_ownership(store):
    store.ensure_bot(FLOW, "foreign", "外部")
    data = project(store)
    with pytest.raises(ValueError):
        store.write(PROJECT, dict(data, permission_mode="full_access"), expected_etag=None)
    with pytest.raises(UnsafePathError):
        store.write(PROJECT, dict(data, workspace_root=str(store.data_root)), expected_etag=None)
    with pytest.raises(ValueError):
        store.write(PROJECT, dict(data, default_manager_bot="foreign"), expected_etag=None)
    tag = store.write(PROJECT, data, expected_etag=None)
    with pytest.raises(OwnershipError):
        store.write(PROJECT, dict(data, default_manager_bot="foreign"), expected_etag=tag)
    with pytest.raises(OwnershipError):
        store.write(GROUP, group("foreign"), expected_etag=None)
    store.ensure_bot(STUDIO, "sky", "助手")
    assert PROJECT_MODES == {"own", "ask", "accept-edits", "auto", "full-access"}
    for mode in PROJECT_MODES:
        tag = store.write(PROJECT, dict(data, default_manager_bot="sky", permission_mode=mode),
                          expected_etag=tag)
    store.write(GROUP, group("sky"), expected_etag=None)
    for ref, patch in [(PROJECT, {"project_id": "beta"}), (GROUP, {"group_id": "other"}),
                       (Ref(STUDIO, Kind.BOT, "sky"), {"scope": "personal"})]:
        snap = store.read(ref)
        with pytest.raises(OwnershipError):
            store.write(ref, {**snap.value, **patch}, expected_etag=snap.etag)
    location(store, PROJECT).write_bytes(b"{}")
    with pytest.raises(OwnershipError):
        store.read(GROUP)


@pytest.mark.parametrize("broken", [None, b"broken", b'{"name":"A","id":"other","scope":"personal","project_id":null}'])
def test_no_takeover(store, broken):
    home = location(store, SOUL).parent
    home.mkdir(parents=True)
    (home / "SOUL.md").write_bytes(b"owner")
    if broken is not None:
        (home / "bot.json").write_bytes(broken)
    with pytest.raises(OwnershipError):
        store.ensure_bot(FLOW, "sky", "x")
    assert (home / "SOUL.md").read_bytes() == b"owner"


def test_seed_preservation(store):
    store.ensure_bot(FLOW, "sky", "原名")
    memory = Ref(FLOW, Kind.MEMORY, "sky")
    meta = Ref(FLOW, Kind.BOT, "sky")
    snap = store.read(meta)
    store.write(meta, dict(snap.value, custom={"保留": True}), expected_etag=snap.etag)
    store.write(SOUL, "", expected_etag=store.read(SOUL).etag)
    store.write(memory, "手动编辑", expected_etag=store.read(memory).etag)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda _: store.ensure_bot(FLOW, "sky", "新名"), range(3)))
    assert store.read(SOUL).value == ""
    assert store.read(memory).value == "手动编辑"
    assert store.read(meta).value == dict(snap.value, custom={"保留": True})
    location(store, memory).unlink()
    store.ensure_bot(FLOW, "sky", "原名")
    assert store.read(memory).value == ""


def test_etags_and_encoding(store):
    store.write(PROJECT, project(store), expected_etag=None)
    store.write(GROUP, group(), expected_etag=None)
    store.ensure_bot(FLOW, "sky", "助手")
    topic = Ref(FLOW, Kind.TOPIC, "sky", topic="笔记")
    store.write(topic, "旧", expected_etag=None)
    for ref in (PROJECT, GROUP, Ref(FLOW, Kind.BOT, "sky"), SOUL, Ref(FLOW, Kind.MEMORY, "sky"), topic):
        before = store.read(ref)
        new = dict(before.value, name="中文") if isinstance(before.value, dict) else "中文\r\n"
        tag = store.write(ref, new, expected_etag=before.etag)
        raw = location(store, ref).read_bytes()
        assert not raw.startswith(b"\xef\xbb\xbf") and "中文" in raw.decode()
        assert hashlib.sha256(raw).hexdigest() == tag
        for stale in (before.etag, None):
            with pytest.raises(VersionConflictError) as error:
                store.write(ref, before.value, expected_etag=stale)
            assert error.value.latest_etag == tag and error.value.expected_etag == stale
            assert error.value.ref == ref and error.value.message
        assert store.read(ref).value == new
    location(store, topic).unlink()
    with pytest.raises(VersionConflictError) as error:
        store.write(topic, "更新", expected_etag=tag)
    assert error.value.latest_etag is None


def test_replace_failure(store, monkeypatch):
    store.ensure_bot(FLOW, "sky", "助手")
    before = store.read(SOUL)
    def fail(src, dst):
        assert src.parent == dst.parent and src.read_bytes() == "新".encode()
        raise OSError("injected")
    monkeypatch.setattr(os, "replace", fail)
    with pytest.raises(OSError, match="injected"):
        store.write(SOUL, "新", expected_etag=before.etag)
    assert store.read(SOUL) == before
    assert not list(location(store, SOUL).parent.glob(".space-*"))


@pytest.mark.parametrize("junction", [False, True])
def test_links(store, tmp_path, junction):
    outside = tmp_path / "outside"
    outside.mkdir()
    sentinel = outside / "SOUL.md"
    sentinel.write_bytes(b"safe")
    def link(dest):
        if junction:
            if os.name != "nt":
                pytest.skip("Windows junction only")
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(dest), str(outside)],
                           check=True, capture_output=True)
        else:
            try:
                dest.symlink_to(outside, target_is_directory=True)
            except OSError as exc:
                if getattr(exc, "winerror", None) == 1314:
                    pytest.skip("symlink privilege unavailable")
                raise
    workspace = store.workspace_base[0]
    link(workspace / "link")
    with pytest.raises(UnsafePathError):
        validate_workspace(workspace / "link", [workspace, outside])
    home = location(store, SOUL).parent
    home.parent.mkdir(parents=True)
    link(home)
    with pytest.raises(UnsafePathError):
        store.ensure_bot(FLOW, "sky", "助手")
    assert store.list_bots(FLOW) == []
    with pytest.raises(UnsafePathError):
        store.read(Ref(FLOW, Kind.BOT, "sky"))
    store.ensure_bot(FLOW, "other", "助手")
    assert store.list_bots(FLOW) == ["other"]
    leaf = Ref(FLOW, Kind.SOUL, "other")
    path = location(store, leaf)
    path.unlink()
    if junction:
        link(path)
    else:
        path.symlink_to(sentinel)
    with pytest.raises(UnsafePathError):
        store.write(leaf, "bad", expected_etag=None)
    assert sentinel.read_bytes() == b"safe"


def _race(data, work, barrier, etag, value):
    store = SpaceStore(data, work)
    barrier.wait(timeout=20)
    try:
        return "won", store.write(SOUL, value, expected_etag=etag)
    except VersionConflictError as exc:
        return "lost", exc.latest_etag


def _process(queue, *args):
    queue.put(_race(*args))


@pytest.mark.parametrize("processes", [False, True])
def test_competing_writers(store, processes):
    store.ensure_bot(FLOW, "sky", "助手")
    old = store.read(SOUL)
    values = ["甲" * 10000, "乙" * 10000]
    ctx = multiprocessing.get_context("spawn")
    barrier = ctx.Barrier(2) if processes else threading.Barrier(2)
    args = (store.data_root, store.workspace_base, barrier, old.etag)
    if processes:
        queue = ctx.Queue()
        children = [ctx.Process(target=_process, args=(queue, *args, v)) for v in values]
        for child in children:
            child.start()
        try:
            results = [queue.get(timeout=30) for _ in children]
        finally:
            for child in children:
                child.join(timeout=5)
                if child.is_alive():
                    child.terminate()
                    child.join()
            queue.close()
        assert all(child.exitcode == 0 for child in children)
    else:
        with ThreadPoolExecutor(2) as pool:
            writers = [pool.submit(_race, *args, value) for value in values]
            assert store.read(SOUL).value in [old.value, *values]
            results = [job.result() for job in writers]
    current = store.read(SOUL)
    assert current.value in values
    assert sorted(results) == [("lost", current.etag), ("won", current.etag)]
    # All handles closed, including the one taken by the losing writer.
    (store.data_root / ".space.lock").unlink()
