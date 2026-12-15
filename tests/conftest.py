"""Provide pytest equivalents of the standalone backend scripts' setup."""
import pytest


@pytest.fixture
def tmp(tmp_path, monkeypatch):
    from app import main
    monkeypatch.setattr(main, "sessions", main.sessions)
    return tmp_path


@pytest.fixture
def kb(tmp_path, request):
    return request.module.build_kb(tmp_path / "knowledge")
