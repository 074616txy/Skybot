# app/knowledge/loader.py
# =====================================================
# 【知识库读取层】递归读取本地 Markdown / TXT，切成带来源信息的片段。
#
# 为什么先切分再检索？
#   LLM 的上下文有限，整篇文档塞进去既贵又吵。检索的最小单位是"片段"（chunk），
#   每个片段都要能回答两个问题：内容是什么？出自哪个文件的哪一节？
#   所以片段里必须带元数据（相对路径 + 标题链），否则答完没法让人去核对出处。
#
# 安全边界（本阶段硬性要求）：
#   1. 只读：这里没有任何写文件、改文件、删文件的代码。
#   2. 只读根目录内的 .md / .txt：路径先 resolve，再确认仍在根目录内，
#      防止符号链接或 ../ 把读取范围扩到知识库之外。
#   3. 用户文件不进 Git：data/knowledge/ 已在 .gitignore 里。
#
# 切分策略：
#   · Markdown 按标题层级切成"节"，标题链（如 "安装 > Windows"）作为片段标题；
#   · 一节太长就按空行（段落）继续切，单段仍超长则硬切并带少量重叠，
#     保证片段不会大到把上下文撑爆，也不会在句中断得太碎。
# =====================================================

import logging
import re
from dataclasses import dataclass, field
from pathlib import Path

logger = logging.getLogger(__name__)

# 只认这两种后缀：其他格式（pdf/docx）需要额外解析库，本阶段明确不做
SUPPORTED_SUFFIXES = (".md", ".txt")

# 单个片段的目标长度（字符数）。太小会把一句话切断，太大又会挤占上下文。
MAX_CHUNK_CHARS = 600

# 硬切长段落时的重叠长度：让跨切点的句子在两块里都出现，避免检索漏掉
CHUNK_OVERLAP_CHARS = 80

# Markdown 标题：1~6 级，允许 "## 标题 ##" 这种收尾井号
_HEADING_PATTERN = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")


@dataclass
class Chunk:
    """一个可检索的片段。"""

    # 相对知识库根目录的路径（用 / 分隔，跨平台稳定，也方便人直接定位）
    rel_path: str
    # 标题链，如 "安装 > Windows"；纯 TXT 没有标题时用文件名
    title: str
    # 片段正文
    text: str
    # 本节内第几块（从 0 开始），仅用于排查重复
    ordinal: int = 0
    # 预留：将来加向量检索时放相似度等附加信息，现在不用
    extra: dict = field(default_factory=dict)


class KnowledgeLoader:
    def __init__(self, root: str | Path, max_chunk_chars: int = MAX_CHUNK_CHARS):
        self.root = Path(root)
        self.max_chunk_chars = max(1, max_chunk_chars)

    # ---------- 文件发现 ----------

    def _iter_files(self) -> list[Path]:
        """列出根目录内所有可读资料；目录缺失时返回空列表（不抛异常）。"""
        if not self.root.is_dir():
            logger.warning(f"[知识库] 资料目录不存在或不是目录：{self.root}")
            return []

        root_resolved = self.root.resolve()
        files: list[Path] = []
        for path in sorted(self.root.rglob("*")):
            if not path.is_file():
                continue
            if path.suffix.lower() not in SUPPORTED_SUFFIXES:
                continue
            # 关键防线：resolve() 后必须仍在根目录内。
            # 符号链接、junction 指到外部目录时，这里会把它们挡掉。
            try:
                path.resolve().relative_to(root_resolved)
            except ValueError:
                logger.warning(f"[知识库] 跳过根目录之外的文件：{path}")
                continue
            files.append(path)
        return files

    def _read_text(self, path: Path) -> str | None:
        """读文件；编码错误 / 无权限 / 空文件都只记 warning 并跳过，不打断整次检索。"""
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            # 常见于 Windows 记事本另存的 GBK 文件：先试带 BOM 的 UTF-8，再放弃
            try:
                text = path.read_text(encoding="utf-8-sig")
            except (UnicodeDecodeError, OSError) as e:
                logger.warning(f"[知识库] 编码无法识别，跳过 {path}：{e}")
                return None
        except OSError as e:
            logger.warning(f"[知识库] 读取失败，跳过 {path}：{e}")
            return None

        if not text.strip():
            logger.info(f"[知识库] 空文件，跳过 {path}")
            return None
        return text

    # ---------- 对外入口 ----------

    def load_chunks(self) -> list[Chunk]:
        """读取并切分全部资料。

        每次都重新读盘：文件改了，下一次检索立刻生效，不需要重启服务。
        代价是要重复分词建索引——资料量小的时候完全可以接受，这一点写在 README 里。
        """
        chunks: list[Chunk] = []
        for path in self._iter_files():
            text = self._read_text(path)
            if text is None:
                continue
            rel_path = path.relative_to(self.root).as_posix()
            chunks.extend(self._split_markdown(rel_path, text))
        return chunks

    # ---------- 切分 ----------

    def _split_markdown(self, rel_path: str, text: str) -> list[Chunk]:
        """按标题切节，再把过长的节按段落切开。"""
        lines = text.splitlines()
        is_markdown = rel_path.lower().endswith(".md")

        chunks: list[Chunk] = []
        heading_stack: list[tuple[int, str]] = []  # [(级别, 标题)]
        body: list[str] = []

        def flush():
            """把当前累积的正文按标题链切块落盘（内部函数，直接改外层局部变量）。"""
            if not body:
                return
            section_text = "\n".join(body).strip()
            body.clear()
            if not section_text:
                return
            title = self._title_of(heading_stack, rel_path)
            for ordinal, piece in enumerate(self._piecewise(section_text)):
                chunks.append(
                    Chunk(rel_path=rel_path, title=title, text=piece, ordinal=ordinal)
                )

        for line in lines:
            match = _HEADING_PATTERN.match(line) if is_markdown else None
            if not match:
                body.append(line)
                continue

            # 遇到新标题：先把上一节收尾
            flush()
            level = len(match.group(1))
            heading_text = match.group(2).strip()
            # 同级或更高级的标题，把栈里比它深/等的标题弹掉，保持"标题链"正确
            while heading_stack and heading_stack[-1][0] >= level:
                heading_stack.pop()
            heading_stack.append((level, heading_text))

        flush()
        return chunks

    @staticmethod
    def _title_of(heading_stack: list[tuple[int, str]], rel_path: str) -> str:
        if heading_stack:
            return " > ".join(text for _, text in heading_stack)
        # 纯 TXT 或 Markdown 开头没有标题：用文件名兜底，至少能定位到文件
        return Path(rel_path).stem

    def _piecewise(self, text: str) -> list[str]:
        """把一节切成不超过 max_chunk_chars 的若干块。

        先按空行分段，能装下就合并；单段本身超长就硬切（带重叠）。
        """
        if len(text) <= self.max_chunk_chars:
            return [text]

        pieces: list[str] = []
        buffer = ""

        def push_buffer():
            nonlocal buffer
            if buffer.strip():
                pieces.append(buffer.strip())
            buffer = ""

        for para in re.split(r"\n\s*\n", text):
            para = para.strip()
            if not para:
                continue
            # 单段就超长：先收掉缓冲，再硬切这一段
            if len(para) > self.max_chunk_chars:
                push_buffer()
                pieces.extend(self._hard_split(para))
                continue
            # 合并后超长：先把缓冲落一块，再从这里重新累积
            if len(buffer) + len(para) + 2 > self.max_chunk_chars:
                push_buffer()
            buffer = f"{buffer}\n\n{para}" if buffer else para

        push_buffer()
        return pieces

    def _hard_split(self, para: str) -> list[str]:
        """按固定长度硬切，并在切点处向后重叠一点，避免跨块的句子两边都没有。"""
        step = self.max_chunk_chars - CHUNK_OVERLAP_CHARS
        return [para[i : i + self.max_chunk_chars] for i in range(0, len(para), step)]
