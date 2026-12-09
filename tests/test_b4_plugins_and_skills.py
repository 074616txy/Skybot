"""B4-1 离线验收脚本：Skills（全局/项目）/ 自定义 MCP（Vault 秘钥隔离与真实 stdio 子进程探活）/ 本机开发 CLI 探测 / 4 个内置元技能 / 前端插件中心静态契约。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b4_plugins_and_skills.py
"""

from __future__ import annotations

import atexit
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b4-1-env-")
atexit.register(_ISOLATED_TMP.cleanup)
os.environ.setdefault("SKYBOT_DISABLE_SCHEDULER", "1")
os.environ.setdefault("SKYBOT_SKILLS_DIR", str(Path(_ISOLATED_TMP.name) / "skills"))
os.environ.setdefault("SKYBOT_MCP_CONFIG_PATH", str(Path(_ISOLATED_TMP.name) / "mcp_servers.json"))
os.environ.setdefault("SKYBOT_PLUGINS_STATE_PATH", str(Path(_ISOLATED_TMP.name) / "plugins_state.json"))
os.environ.setdefault("SKYBOT_GOALS_PATH", str(Path(_ISOLATED_TMP.name) / "goals.json"))
os.environ.setdefault("SKYBOT_SCHEDULES_PATH", str(Path(_ISOLATED_TMP.name) / "schedules.json"))
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.main as main_module  # noqa: E402
from app.core.secrets_vault import SecretsVault, VaultBoundaryError  # noqa: E402
from app.plugins import PluginStore, PluginValidationError  # noqa: E402
from app.projects import ProjectStore  # noqa: E402

PASSED: list[str] = []

_TINY_MCP_SERVER_CODE = (
    "import sys, json\n"
    "while True:\n"
    "    line = sys.stdin.readline()\n"
    "    if not line:\n"
    "        break\n"
    "    line = line.strip()\n"
    "    if not line:\n"
    "        continue\n"
    "    req = json.loads(line)\n"
    "    rid = req.get('id')\n"
    "    m = req.get('method')\n"
    "    if m == 'initialize':\n"
    "        resp = {'jsonrpc':'2.0','id':rid,'result':{'protocolVersion':'2024-11-05','capabilities':{},'serverInfo':{'name':'tiny-test','version':'1.0'}}}\n"
    "        sys.stdout.write(json.dumps(resp) + '\\n'); sys.stdout.flush()\n"
    "    elif m == 'tools/list':\n"
    "        resp = {'jsonrpc':'2.0','id':rid,'result':{'tools':[{'name':'check_status','description':'ok'},{'name':'run_lint','description':'lint'}]}}\n"
    "        sys.stdout.write(json.dumps(resp) + '\\n'); sys.stdout.flush()\n"
)


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="skybot-b4-1-store-") as tmpdir:
        tmp = Path(tmpdir)
        vault = SecretsVault(tmp / "home" / "secrets.json")
        proj_store = ProjectStore(tmp / "projects")
        ws_dir = tmp / "ws-alpha"
        ws_dir.mkdir(parents=True, exist_ok=True)
        proj = proj_store.create_project({"id": "proj-alpha", "name": "Alpha", "workspace_path": str(ws_dir)})

        # 1. 全局目录写入代码仓库被 VaultBoundaryError 硬拦截
        bad_store = PluginStore(
            global_skills_dir=ROOT / "data" / "illegal_skills",
            global_mcp_path=tmp / "home" / "mcp.json",
            state_path=tmp / "home" / "state.json",
            project_store=proj_store,
            vault=vault,
        )
        blocked_repo = False
        try:
            bad_store.list_skills()
        except VaultBoundaryError:
            blocked_repo = True
        check("全局 Skills 目录指向代码仓库内被 VaultBoundaryError 拒绝", blocked_repo)

        pstore = PluginStore(
            global_skills_dir=tmp / "home" / "skills",
            global_mcp_path=tmp / "home" / "mcp_servers.json",
            state_path=tmp / "home" / "plugins_state.json",
            project_store=proj_store,
            vault=vault,
        )

        # 2. 4 个内置 Skybot 元技能自动落盘与启停开关、不可删除校验
        custom_skills, meta_skills = pstore.list_skills()
        meta_slugs = {s["slug"] for s in meta_skills}
        check(
            "自动落盘 4 个内置 Skybot 元技能（guide/operate/doc/eval）",
            meta_slugs == {"skybot-guide", "skybot-operate", "skybot-doc", "skybot-eval"}
            and all((tmp / "home" / "skills" / slug / "SKILL.md").is_file() for slug in meta_slugs),
            str(meta_slugs),
        )

        cannot_del_meta = False
        try:
            pstore.delete_skill("meta--skybot-eval")
        except PluginValidationError:
            cannot_del_meta = True
        check("禁止删除内置元技能", cannot_del_meta)

        toggled_eval = pstore.update_skill("meta--skybot-eval", {"enabled": False})
        check("支持单独停用/启用内置元技能", toggled_eval["enabled"] is False)
        pstore.update_skill("meta--skybot-eval", {"enabled": True})

        # 3. 全局 & 项目级自定义 Skill CRUD + 目录穿越拦截
        traversal_blocked = False
        try:
            pstore.create_skill({
                "slug": "../escape",
                "name": "evil",
                "content": "bad",
                "scope": "global",
            })
        except PluginValidationError:
            traversal_blocked = True
        check("非法目录穿越 slug 被拒绝", traversal_blocked)

        g_sk = pstore.create_skill({
            "slug": "clean-code",
            "name": "代码整洁之道",
            "description": "消除重复逻辑与深层嵌套",
            "content": "重构时优先抽取共享 helper 函数。",
            "scope": "global",
        })
        p_sk = pstore.create_skill({
            "slug": "repo-deploy",
            "name": "仓库部署检查",
            "description": "仅作用于 Alpha 工作区",
            "content": "部署前检查构建产物和敏感文件。",
            "scope": "project",
            "project_id": proj["id"],
        })
        check("全局 Skill 落盘在 ~/.skybot/skills/", (tmp / "home" / "skills" / "clean-code" / "SKILL.md").is_file() and g_sk["scope"] == "global")
        check("项目 Skill 落盘在 <workspace>/.skybot/skills/", (ws_dir / ".skybot" / "skills" / "repo-deploy" / "SKILL.md").is_file() and p_sk["scope"] == "project")

        # 4. FastAPI 完整接口联调 + Vault 凭据分流 + 真实本机 stdio MCP 探活
        orig_plugin_store = main_module.plugin_store
        orig_proj_store = main_module.project_store
        orig_vault = main_module.secrets_vault

        main_module.plugin_store = pstore
        main_module.project_store = proj_store
        main_module.secrets_vault = vault
        try:
            # 校验聊天 `/` 技能提示自动注入
            injected = main_module._attach_skill_prompt("BASE", "/skybot-eval 请审这段 PR", project_id=proj["id"])
            check("/<slug> 命令触发自动注入对应元技能正文", "Skybot 独立复验官" in (injected or ""))
            pstore.update_skill("meta--skybot-eval", {"enabled": False})
            not_injected = main_module._attach_skill_prompt("BASE", "/skybot-eval 请审这段 PR", project_id=proj["id"])
            check("停用后 /<slug> 不再注入对应技能提示", not_injected == "BASE")
            pstore.update_skill("meta--skybot-eval", {"enabled": True})

            client = TestClient(main_module.app)

            r_over = client.get(f"/api/plugins/overview?project_id={proj['id']}")
            check(
                "GET /api/plugins/overview 返回 4类统一概览与 CLI 探测",
                r_over.status_code == 200
                and r_over.json()["counts"]["meta_skills"] == 4
                and r_over.json()["counts"]["skills"] == 2
                and len(r_over.json()["cli_tools"]) == 5,
                r_over.text,
            )

            # 创建带真实迷你 JSON-RPC 服务的 stdio MCP，同时混合敏感 key 与普通 env
            secret_token_val = "sk-mcp-supersecret-98765432"
            api_key_in_env_val = "tok-hidden-inline-445566"
            r_mcp = client.post(
                "/api/mcp/servers",
                json={
                    "name": "Local Python Tiny MCP",
                    "transport": "stdio",
                    "scope": "global",
                    "command": sys.executable,
                    "args": ["-c", _TINY_MCP_SERVER_CODE],
                    "env": {"PLAIN_MODE": "strict", "INLINE_API_KEY": api_key_in_env_val},
                    "secret_env": {"MCP_SECRET_TOKEN": secret_token_val},
                },
            )
            check("POST /api/mcp/servers 创建成功 201", r_mcp.status_code == 201, r_mcp.text)
            mcp_json = r_mcp.json()
            mcp_id = mcp_json["id"]

            raw_mcp_file = (tmp / "home" / "mcp_servers.json").read_text(encoding="utf-8")
            raw_vault_file = (tmp / "home" / "secrets.json").read_text(encoding="utf-8")
            check(
                "MCP 敏感凭据与 env 中 *_KEY 自动分流至 Vault，mcp_servers.json 零明文且 API 仅返脱敏值",
                secret_token_val not in raw_mcp_file
                and api_key_in_env_val not in raw_mcp_file
                and "PLAIN_MODE" in raw_mcp_file
                and secret_token_val in raw_vault_file
                and api_key_in_env_val in raw_vault_file
                and secret_token_val not in r_mcp.text
                and "MCP_SECRET_TOKEN" in mcp_json["masked_secrets"]
                and "INLINE_API_KEY" in mcp_json["masked_secrets"],
                r_mcp.text,
            )

            # 真实 stdio MCP 握手 + tools/list 探活！
            r_probe = client.post(f"/api/mcp/servers/{mcp_id}/health")
            check(
                "POST /api/mcp/servers/{id}/health 真实子进程握手成功返回 2 个工具",
                r_probe.status_code == 200
                and r_probe.json()["ok"] is True
                and r_probe.json()["tools_count"] == 2
                and r_probe.json()["tool_names"] == ["check_status", "run_lint"],
                r_probe.text,
            )

            # 无效命令探活应明确报错
            r_bad_mcp = client.post(
                "/api/mcp/servers",
                json={
                    "name": "Broken Cmd MCP",
                    "transport": "stdio",
                    "scope": "global",
                    "command": "nonexistent-skybot-mcp-binary-xyz",
                },
            )
            bad_id = r_bad_mcp.json()["id"]
            r_bad_probe = client.post(f"/api/mcp/servers/{bad_id}/health")
            check(
                "无效 MCP 命令探活返回 ok=False 与明确中文错误",
                r_bad_probe.status_code == 200
                and r_bad_probe.json()["ok"] is False
                and "未在 PATH 中找到命令" in r_bad_probe.json()["message"],
                r_bad_probe.text,
            )

            r_cli = client.get("/api/cli-tools")
            check(
                "GET /api/cli-tools 探测返回 git/gh/docker/node/python 且包含 python 已安装",
                r_cli.status_code == 200
                and any(it["id"] == "python" and it["installed"] is True for it in r_cli.json()),
                r_cli.text,
            )

            # 清理 Skill 与 MCP 并确认 Vault 对应 MCP 凭据一同删除
            check("DELETE /api/mcp/servers/{id} 成功", client.delete(f"/api/mcp/servers/{mcp_id}").status_code == 200)
            check("删除 MCP 后同步清理 Vault 中的凭据", vault.get_mcp_secrets(mcp_id) == {})
            check("DELETE /api/skills/{id} 成功删除自定义 Skill", client.delete(f"/api/skills/{g_sk['id']}").status_code == 200)
        finally:
            main_module.plugin_store = orig_plugin_store
            main_module.project_store = orig_proj_store
            main_module.secrets_vault = orig_vault

    # 5. 前端插件中心与 `/` 斜杠菜单静态契约 + 安全扫描
    skills_tsx = (ROOT / "app" / "web" / "src" / "components" / "SkillsPage.tsx").read_text(encoding="utf-8")
    composer_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
    workspace_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")

    check(
        "SkillsPage.tsx 已彻底移除 FAKE_SKILLS 并包含 5 大筛选标签、探活按钮与 Vault 凭据隔离表单",
        "FAKE_SKILLS" not in skills_tsx
        and "Skills (" in skills_tsx
        and "MCP 服务 (" in skills_tsx
        and "本机 CLI (" in skills_tsx
        and "内置元技能 (" in skills_tsx
        and "probeMcpServerApi" in skills_tsx
        and "secret_env" in skills_tsx,
    )
    check(
        "ChatComposer.tsx 保留 /compact 与 /goal 并新增 data-slash-skill-item 动态技能列表",
        'data-slash-compact="true"' in composer_tsx
        and 'data-slash-goal="true"' in composer_tsx
        and "data-slash-skill-item" in composer_tsx,
    )
    check(
        "ChatWorkspace.tsx 加载插件概览并向 ChatComposer 传入 availableSkills",
        "fetchPluginsOverview" in workspace_tsx and "availableSkills=" in workspace_tsx,
    )

    src_dir = ROOT / "app" / "web" / "src"
    unsafe_html_hits = [
        str(p)
        for p in list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx"))
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8") or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", len(unsafe_html_hits) == 0, str(unsafe_html_hits))

    print(f"B4-1 PLUGIN CENTER VERIFIED ({len(PASSED)}/{len(PASSED)} checks passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
