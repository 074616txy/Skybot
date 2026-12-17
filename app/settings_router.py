"""Local preferences and provider directory. No credential lookup at import."""
import asyncio
import json
import os
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    TypeAdapter,
    ValidationError,
    field_validator,
)

from . import p1_router as api
from .local_json import save
from .p1_router import P1Route, Store, error
from .schemas.projects import StudioPermissionLevel
from .schemas.workstation import Shell, ShellOptions
from .settings_usage import usage_router
from .space_paths import checked_path, directory
from .workstation import workstation
from .p1_sessions import router as session_router

router = APIRouter()
router.include_router(api.router)
router.include_router(api.deletions)
router.include_router(session_router)
router.include_router(usage_router)
router.include_router(workstation)
settings = APIRouter(prefix="/api/p1/settings", route_class=P1Route)
Name = Annotated[str, Field(min_length=1, pattern=r"\S")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Agent(Strict):
    id: Name
    enabled: bool = True
    thinking: bool = False
    weight: int = 0


class Agents(Strict):
    default_agent: Name = "skylo"
    default_model: Name = "gemini-4"
    auto_update: bool = True
    strict_selected_model: bool = False
    items: list[Agent] = []


class Plugins(Strict):
    connectors: dict[str, bool] = {}
    skills: dict[str, bool] = {}
    custom_plugins: list[dict[str, JsonValue]] = []


class Appearance(Strict):
    theme: Name = "one-dark"
    follow_system: bool = False
    language: Literal["zh", "en", "ja"] = "zh"
    font_size: Literal["standard", "large", "xlarge"] = "standard"
    reduced_motion: bool = False
    show_dynamic_island: bool = True
    sound_enabled: bool = True


class Studio(Strict):
    model_config = ConfigDict(extra="allow")
    permission_mode: StudioPermissionLevel = "ask"
    workspace_base: str = ""


class Spaces(Strict):
    flow: dict[str, JsonValue] = {}
    studio: Studio = Studio()


class Preferences(Strict):
    shell: ShellOptions = ShellOptions()
    agents: Agents = Agents()
    plugins: Plugins = Plugins()
    appearance: Appearance = Appearance()
    spaces: Spaces = Spaces()


def merge(old, changes):
    for key, value in changes.items():
        if isinstance(value, dict) and isinstance(old.get(key), dict):
            merge(old[key], value)
        else:
            old[key] = value


def settings_file(store, name):
    folder = directory(checked_path(store.data_root, ("settings",)), create=True)
    return checked_path(folder, (name,))


def preferences(store, changes=None):
    with store._locked():
        path = settings_file(store, "global.json")
        exists = path.exists()
        value = Preferences.model_validate_json(path.read_bytes()) if exists else Preferences()
        if changes is not None:
            data = value.model_dump()
            merge(data, changes)
            try:
                value = Preferences.model_validate(data)
            except ValidationError:
                return error(422, "invalid_request", "Check settings fields and types.")
        value.spaces.studio.workspace_base = os.pathsep.join(map(str, store.workspace_base))
        if changes is not None or not exists:
            save(path, value.model_dump())
        return value


@settings.get("", response_model=Preferences)
def read_settings(store: Store):
    return preferences(store)


@settings.put("", response_model=Preferences)
def update_settings(store: Store, changes: dict[str, JsonValue]):
    return preferences(store, changes)


class Endpoint(Strict):
    base_url: Name
    api_key: Name = Field(repr=False, pattern=r"^[!-~]+$")

    @field_validator("api_key")
    @classmethod
    def reject_mask(cls, value):
        if value == "****" or value.startswith("sk-****"):
            raise ValueError("Replace the display mask with a key")
        return value

    @field_validator("base_url")
    @classmethod
    def validate_url(cls, value):
        try:
            url = httpx.URL(value)
        except httpx.InvalidURL:
            raise ValueError("Invalid endpoint") from None
        if (url.scheme not in ("http", "https") or not url.host or url.userinfo
                or any(c in value for c in "?#\\ ") or not value.isascii()):
            raise ValueError("Invalid endpoint")
        return value.rstrip("/")


class Provider(Endpoint):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: Name
    models: list[Name] = []
    enabled: bool = True

    def public(self):
        mask = "sk-****" + self.api_key[-4:] if len(self.api_key) > 8 else "****"
        return {**self.model_dump(), "api_key": mask}


providers = TypeAdapter(list[Provider])


def load_providers(path):
    return providers.validate_json(path.read_bytes()) if path.exists() else []


def persist(path, rows):
    save(path, [row.model_dump() for row in rows])


@settings.get("/providers")
def list_providers(store: Store):
    with store._locked():
        return [p.public() for p in load_providers(settings_file(store, "providers.json"))]


@settings.post("/providers", status_code=201)
def add_provider(store: Store, provider: Provider):
    with store._locked():
        path = settings_file(store, "providers.json")
        rows = load_providers(path)
        if any(p.id == provider.id for p in rows):
            return error(409, "provider_exists", "Provider ID already exists.")
        persist(path, [*rows, provider])
        return provider.public()


@settings.put("/providers/{provider_id}")
def update_provider(store: Store, provider_id: str, changes: dict[str, JsonValue]):
    with store._locked():
        path = settings_file(store, "providers.json")
        rows = load_providers(path)
        for i, old in enumerate(rows):
            if old.id != provider_id:
                continue
            if changes.get("api_key") == old.public()["api_key"]:
                changes.pop("api_key")
            try:
                new = Provider.model_validate({**old.model_dump(), **changes})
            except ValidationError:
                return error(422, "invalid_request", "Check provider fields and types.")
            if new.id != old.id or (new.base_url != old.base_url and new.api_key == old.api_key):
                return error(422, "invalid_request", "Keep ID unchanged and rotate key for a new URL.")
            rows[i] = new
            persist(path, rows)
            return new.public()
        raise FileNotFoundError


@settings.delete("/providers/{provider_id}")
def delete_provider(store: Store, provider_id: str):
    with store._locked():
        path = settings_file(store, "providers.json")
        rows = load_providers(path)
        kept = [p for p in rows if p.id != provider_id]
        if len(kept) == len(rows):
            raise FileNotFoundError
        persist(path, kept)
        return {"deleted": True}


async def discover(endpoint):
    async with httpx.AsyncClient(timeout=5, follow_redirects=False, trust_env=False) as client:
        async with client.stream("GET", endpoint.base_url + "/models",
                                 headers={"Authorization": "Bearer " + endpoint.api_key}) as res:
            res.raise_for_status()
            raw = bytearray()
            async for chunk in res.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > 2_000_000:
                    raise ValueError
    rows = json.loads(raw)["data"]
    if not isinstance(rows, list):
        raise ValueError
    ids = [row["id"] for row in rows]
    if any(not isinstance(mid, str) or not mid.strip() or endpoint.api_key in mid for mid in ids):
        raise ValueError
    return list(dict.fromkeys(ids))


@settings.post("/providers/scan")
async def scan(endpoint: Endpoint):
    try:
        return {"models": await asyncio.wait_for(discover(endpoint), timeout=5)}
    except (asyncio.TimeoutError, httpx.TimeoutException):
        return error(504, "scan_timeout", "Model discovery timed out.")
    except (httpx.HTTPError, ValueError, KeyError, TypeError, RecursionError):
        return error(502, "scan_failed", "Check endpoint, credentials and model list format.")


def shell_view(value: Preferences) -> Shell:
    return Shell(**value.shell.model_dump(), default_agent_id=value.agents.default_agent,
                 default_model=value.agents.default_model)


shell = APIRouter(prefix="/api/p1", route_class=P1Route)


@shell.get("/shell-state")
def read_shell(store: Store) -> Shell:
    return shell_view(preferences(store))


@shell.put("/shell-state")
def update_shell(body: Shell, store: Store) -> Shell:
    changes = body.model_dump(exclude_unset=True)
    agents = {}
    for key, target in (("default_agent_id", "default_agent"), ("default_model", "default_model")):
        if key in changes:
            agents[target] = changes.pop(key)
    return shell_view(preferences(store, {"shell": changes, "agents": agents}))


router.include_router(shell)
router.include_router(settings)
