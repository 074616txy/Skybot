"""测试「由项目管理 Bot」模型：ProjectStore、群聊按项目归属、项目单聊与 Bot 个人主聊天物理隔离。

独立脚本运行：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_projects_isolation.py
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from app import main as main_mod
from app.bots.store import BotStore
from app.core.session_manager import SessionManager
from app.groups.store import GroupStore
from app.memory.session_store import SessionStore
from app.projects.store import DEFAULT_PROJECT_ID, ProjectStore

passed = 0
failed = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global passed, failed
    if condition:
        passed += 1
        print(f"  [PASS] {name}")
    else:
        failed += 1
        print(f"  [FAIL] {name}" + (f" -> {detail}" if detail else ""))


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        p_store = ProjectStore(base_dir=tmp_path / "projects")
        b_store = BotStore(base_dir=tmp_path / "bots")
        g_store = GroupStore(base_dir=tmp_path / "groups")
        s_store = SessionStore(base_dir=tmp_path / "sessions")
        s_mgr = SessionManager(max_sessions=20, store=s_store)

        with (
            patch.object(main_mod, "project_store", p_store),
            patch.object(main_mod, "bot_store", b_store),
            patch.object(main_mod, "group_store", g_store),
            patch.object(main_mod, "sessions", s_mgr),
        ):
            client = TestClient(main_mod.app)

            print("\n=== 1. ProjectStore CRUD 与默认项目 ===")
            r = client.get("/projects")
            check("GET /projects 返回 200", r.status_code == 200)
            projects = r.json()["projects"]
            check("默认种子包含 1 个 Skybot 工作站项目", len(projects) == 1 and projects[0]["id"] == DEFAULT_PROJECT_ID)

            r_create = client.post(
                "/projects",
                json={"name": "个人知识库", "workspace_path": r"D:\Develop\My-KB", "description": "知识库项目"},
            )
            check("POST /projects 创建成功 201", r_create.status_code == 201, r_create.text)
            proj2 = r_create.json()
            proj2_id = proj2["id"]
            check("项目保存了 workspace_path", proj2["workspace_path"] == r"D:\Develop\My-KB")

            r_del_default = client.delete(f"/projects/{DEFAULT_PROJECT_ID}")
            check("默认项目不可删除 (400)", r_del_default.status_code == 400)

            print("\n=== 2. 群聊按 project_id 归属与过滤 ===")
            # 先触发一次 GET /groups，确保默认主群聊 team-main 已种子化
            r_g_init = client.get("/groups")
            check("首次 GET /groups 种子化默认群且归属默认项目", r_g_init.status_code == 200 and r_g_init.json()["groups"][0]["project_id"] == DEFAULT_PROJECT_ID)

            r_g1 = client.post(
                "/groups",
                json={"name": "知识库研发群", "project_id": proj2_id, "member_ids": ["bot"]},
            )
            check("POST /groups 绑定 project_id 成功", r_g1.status_code == 201 and r_g1.json()["project_id"] == proj2_id)

            r_g_default = client.get(f"/groups?project_id={DEFAULT_PROJECT_ID}")
            r_g_proj2 = client.get(f"/groups?project_id={proj2_id}")
            check(
                "按 project_id 过滤群聊互不串台",
                len(r_g_default.json()["groups"]) == 1
                and r_g_default.json()["groups"][0]["id"] == "team-main"
                and len(r_g_proj2.json()["groups"]) == 1
                and r_g_proj2.json()["groups"][0]["name"] == "知识库研发群",
            )

            print("\n=== 3. 项目内单聊 vs Bot 个人主聊天物理隔离 ===")
            # 模拟写入 1 条 Bot 个人主聊天 + 1 条项目内单聊
            s_store.save(
                "skybot-bot",
                [{"role": "user", "content": "个人主聊天的消息"}, {"role": "assistant", "content": "收到个人消息"}],
                bot_id="bot",
                project_id=None,
            )
            s_store.save(
                f"p-{proj2_id}-bot-1",
                [{"role": "user", "content": "知识库项目里的单聊"}, {"role": "assistant", "content": "收到项目消息"}],
                bot_id="bot",
                project_id=proj2_id,
            )

            r_personal = client.get("/sessions?bot_id=bot&scope=personal")
            r_project_only = client.get(f"/sessions?project_id={proj2_id}")
            r_all_project = client.get("/sessions?scope=project")
            check(
                "scope=personal 只返回 Bot 个人域会话（不含项目单聊）",
                len(r_personal.json()["sessions"]) == 1
                and r_personal.json()["sessions"][0]["session_id"] == "skybot-bot"
                and r_personal.json()["sessions"][0]["project_id"] is None,
                str(r_personal.json()),
            )
            check(
                "按 project_id 只返回该项目专属单聊（不含 Bot 主聊天）",
                len(r_project_only.json()["sessions"]) == 1
                and r_project_only.json()["sessions"][0]["session_id"] == f"p-{proj2_id}-bot-1"
                and r_project_only.json()["sessions"][0]["project_id"] == proj2_id,
                str(r_project_only.json()),
            )
            check(
                "scope=project 只返回归属项目的单聊",
                len(r_all_project.json()["sessions"]) == 1,
            )

            print("\n=== 4. _merge_project_context 注入项目上下文 ===")
            merged = main_mod._merge_project_context(proj2_id, {"nickname": "Skyron"})
            check(
                "合并项目上下文包含 project_name 与 workspace_path 且保留原 user_context",
                merged is not None
                and merged.get("nickname") == "Skyron"
                and merged.get("project_name") == "个人知识库"
                and merged.get("workspace_path") == r"D:\Develop\My-KB",
                str(merged),
            )
            check(
                "project_id=None 时不注入项目上下文",
                main_mod._merge_project_context(None, {"nickname": "Skyron"}) == {"nickname": "Skyron"},
            )

            print("\n=== 5. 删除非默认项目 ===")
            r_del = client.delete(f"/projects/{proj2_id}")
            check("DELETE /projects/{id} 成功", r_del.status_code == 200 and r_del.json()["deleted"] is True)
            check("删除后 GET 返回 404", client.get(f"/projects/{proj2_id}").status_code == 404)

    print(f"\n总结：{passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
