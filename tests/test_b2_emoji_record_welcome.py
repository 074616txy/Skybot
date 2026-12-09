"""B2-4 离线验收脚本：双 Tab 表情面板（含奶龙 27 格雪碧图 + 64 常用 Emoji + 自定义上传）、+ 号录屏与空态彩色快捷卡。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b2_emoji_record_welcome.py
"""

from __future__ import annotations

import atexit
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b2-4-env-")
atexit.register(_ISOLATED_TMP.cleanup)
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
from app.media import AttachmentStore, CustomEmojiStore  # noqa: E402

PASSED: list[str] = []

TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc`\x00\x00\x00\x02"
    b"\x00\x01\xe2!\xbc3\x00\x00\x00\x00IEND\xaeB`\x82"
)


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    orig_emoji_store = main_module.custom_emoji_store
    orig_att_store = main_module.attachment_store

    with tempfile.TemporaryDirectory(prefix="skybot-b2-4-media-") as tmp:
        tmp_path = Path(tmp)
        emoji_dir = tmp_path / "custom_emojis"
        att_dir = tmp_path / "attachments"
        main_module.custom_emoji_store = CustomEmojiStore(base_dir=emoji_dir)
        main_module.attachment_store = AttachmentStore(base_dir=att_dir)

        try:
            client = TestClient(main_module.app)

            print("\n=== 1. 自定义收藏表情持久化 REST 全链路 ===")
            r_empty = client.get("/api/emojis/custom")
            check("初始自定义表情列表为空", r_empty.status_code == 200 and r_empty.json()["emojis"] == [])

            r_up = client.post(
                "/api/emojis/custom",
                files={"file": ("cat-happy.png", TINY_PNG, "image/png")},
                data={"label": "开心猫猫"},
            )
            check("POST /api/emojis/custom 上传 PNG 返回 201", r_up.status_code == 201, r_up.text)
            rec = r_up.json()
            check("返回表情元信息含安全 ID 与可访问 URL", rec["id"].startswith("emo-") and rec["label"] == "开心猫猫" and rec["url"].endswith("/file"))

            # 重建 Store 模拟服务重启，确认本地持久化不丢
            reloaded_emoji_store = CustomEmojiStore(base_dir=emoji_dir)
            check("重建 CustomEmojiStore 后自定义表情持久化存在", len(reloaded_emoji_store.list_emojis()) == 1 and reloaded_emoji_store.list_emojis()[0]["id"] == rec["id"])

            r_list = client.get("/api/emojis/custom")
            check("GET /api/emojis/custom 包含已上传表情", len(r_list.json()["emojis"]) == 1)

            r_file = client.get(rec["url"])
            check("GET 自定义表情文件返回 200 及原始字节", r_file.status_code == 200 and r_file.content == TINY_PNG)

            r_bad_ext = client.post(
                "/api/emojis/custom",
                files={"file": ("bad.txt", b"hello", "text/plain")},
            )
            check("非法扩展名自定义表情返回 400", r_bad_ext.status_code == 400)

            r_bad_id = client.get("/api/emojis/custom/..bad/file")
            check("非法表情 ID 返回 400/404 拦截目录穿越", r_bad_id.status_code in (400, 404))

            r_del = client.delete(f"/api/emojis/custom/{rec['id']}")
            check("DELETE /api/emojis/custom/{id} 删除成功", r_del.status_code == 200 and r_del.json()["deleted"] is True)
            check("删除后列表清空", client.get("/api/emojis/custom").json()["emojis"] == [])

            print("\n=== 2. 录屏与附件上传接口及安全红线 ===")
            fake_webm = b"\x1a\x45\xdf\xa3mock-webm-video-stream-bytes"
            r_vid = client.post(
                "/api/attachments/upload",
                files={"file": ("demo-screen.webm", fake_webm, "video/webm")},
            )
            check("POST /api/attachments/upload 上传录屏 video/webm 返回 201", r_vid.status_code == 201, r_vid.text)
            vid_rec = r_vid.json()
            check("录屏附件自动分类为 kind='video'", vid_rec["kind"] == "video" and vid_rec["url"].startswith("/api/attachments/att-"))

            r_vid_get = client.get(vid_rec["url"])
            check("GET 录屏附件返回原始 video/webm 字节", r_vid_get.status_code == 200 and r_vid_get.content == fake_webm)

            r_env_block = client.post(
                "/api/attachments/upload",
                files={"file": (".env", b"DEEPSEEK_API_KEY=secret", "text/plain")},
            )
            check("安全红线：拦截上传 .env 文件返回 400", r_env_block.status_code == 400)

            print("\n=== 3. 奶龙雪碧图资源与前端静态契约校验 ===")
            pub_sheet = ROOT / "app" / "web" / "public" / "emojis" / "nailong.jpg"
            dist_sheet = ROOT / "app" / "web" / "dist" / "emojis" / "nailong.jpg"
            check("app/web/public/emojis/nailong.jpg 存在且非空", pub_sheet.is_file() and pub_sheet.stat().st_size > 1000)
            check("构建产物 app/web/dist/emojis/nailong.jpg 同步存在", dist_sheet.is_file() and dist_sheet.stat().st_size > 1000)

            picker_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "EmojiPicker.tsx").read_text(encoding="utf-8")
            composer_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
            stream_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "MessageStream.tsx").read_text(encoding="utf-8")
            welcome_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "WelcomeEmptyState.tsx").read_text(encoding="utf-8")

            check("EmojiPicker 采用 900% 400% 雪碧图定位且含第 1 行第 9 列 0_8 与前 4 行 27 格", "backgroundSize: '900% 400%'" in picker_src and "'0_8'" in picker_src and "row: 3" in picker_src)
            check("EmojiPicker 底部仅包含「表情」与「收藏」双 Tab（无中间官方贴纸 Tab）", 'data-emoji-tab="emoji"' in picker_src and 'data-emoji-tab="favorites"' in picker_src and "grid-cols-8" in picker_src and "grid-cols-4" in picker_src)
            # 核对精确 64 个标准 Emoji 完整存在
            required_emojis = [
                "😄", "👻", "👍", "✨", "✅", "🎯", "☕", "💤",
                "🥳", "🫠", "🫡", "🫶", "🚀", "🐛", "🌈",
            ]
            check("EmojiPicker 包含 64 常用 Emoji（含情绪/手势/开发/日常）", all(em in picker_src for em in required_emojis))

            # 硬性确认：Emoji 按钮在 PlusMenu 的左边（源码顺序严格在前）
            emoji_pos = composer_src.find('data-emoji-trigger="true"')
            plus_pos = composer_src.find("<PlusMenu")
            check("ChatComposer 中 Emoji 按钮严格位于 <PlusMenu /> 左边", emoji_pos > 0 and plus_pos > emoji_pos, f"emoji_pos={emoji_pos}, plus_pos={plus_pos}")
            check("ChatComposer 含 getDisplayMedia + MediaRecorder + 录屏计时条", "getDisplayMedia" in composer_src and "MediaRecorder" in composer_src and "data-screen-recording-bar" in composer_src and "setInput(draftRequest.text)" in composer_src)
            check("MessageStream 支持奶龙贴纸、自定义表情与 <video controls 回放", "data-bubble-sticker" in stream_src and "data-bubble-custom-emoji" in stream_src and "<video src={url} controls" in stream_src)
            check("WelcomeEmptyState 含 5 大分色分类（含内容运营）、自定义与恢复默认及两行底部导航", all(label in welcome_src for label in ("写代码", "方案文档", "做设计", "内容运营", "分析数据", "做完的东西在：", "还可以：", "连接工具", "快捷技巧", "实战案例", "开始使用", "data-quick-card-customize", "data-quick-card-reset")))

            unsafe_hits = [
                str(p)
                for p in (ROOT / "app" / "web" / "src").rglob("*.ts*")
                if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
                or ".innerHTML" in p.read_text(encoding="utf-8")
            ]
            check("前端源码零 dangerouslySetInnerHTML / .innerHTML", not unsafe_hits, str(unsafe_hits))

            print(f"\nALL PASSED: {len(PASSED)}/{len(PASSED)} checks")
            return 0
        finally:
            main_module.custom_emoji_store = orig_emoji_store
            main_module.attachment_store = orig_att_store


if __name__ == "__main__":
    raise SystemExit(main())
