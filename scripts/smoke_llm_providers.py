"""显式运行的真实请求。只输出受控字段，不回显上游内容或错误。"""

import argparse
import json
import logging
import re
import sys
from itertools import groupby
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
TOOL = {
    "type": "function",
    "function": {
        "name": "ping",
        "description": "Return the supplied integer.",
        "parameters": {
            "type": "object", "properties": {"n": {"type": "integer"}},
            "required": ["n"], "additionalProperties": False,
        },
    },
}


def probe(profile, tool):
    from app.core.llm.providers import DeepSeekProvider, OpenAIProvider
    from app.core.llm.registry import create_client
    from app.core.llm.types import LLMRequest

    provider = (DeepSeekProvider if profile.provider == "deepseek" else OpenAIProvider)(profile)
    prompt = "Call ping exactly once with n=7. Only emit the tool call. No text." if tool else "Reply only OK."
    request = LLMRequest(messages=[{"role": "user", "content": prompt}],
                         tools=[TOOL] if tool else None, allow_retry=False)
    first = None
    events, calls, texts = [], [], []
    passed = False
    start = perf_counter()
    try:
        completions = create_client(profile).chat.completions
        create = completions.create

        def timed_stream(**kwargs):
            # 工具就绪事件在流末才产生，直接计时首个非空 SDK 增量。
            nonlocal first
            with create(**kwargs) as stream:
                for chunk in stream:
                    if first is None and chunk.choices:
                        delta = chunk.choices[0].delta
                        if any(getattr(delta, k, None) for k in ("content", "reasoning_content", "tool_calls")):
                            first = perf_counter()
                    yield chunk

        with patch.object(completions, "create", timed_stream), patch.object(provider, "_record_ledger"):
            for event in provider.stream(request, profile):
                events.append(event.type)
                if event.type == "text_delta":
                    texts.append(event.text)
                elif event.type == "tool_calls_ready":
                    calls.extend(event.tool_calls)
        if tool:
            passed = len(calls) == 1 and calls[0].name == "ping" and json.loads(calls[0].raw_arguments) == {"n": 7}
            summary = "ping(n=7)" if passed else ("未触发工具" if not calls else "工具或参数不符")
        else:
            answer = "".join(texts).strip()
            passed = bool(answer)
            summary = "OK" if answer == "OK" else f"文本长度={len(answer)}"
        passed = passed and events[-1:] == ["done"]
    except Exception as exc:
        events.append("error")
        passed = False
        summary = type(exc).__name__
        if tool and not calls:
            summary += " 未触发工具"
    elapsed = round((perf_counter() - start) * 1000)
    ttft = "N/A" if first is None else f"{round((first - start) * 1000)}ms"
    sequence = ">".join(f"{kind}*{len(list(group))}" for kind, group in groupby(events))
    print("tool" if tool else "qa", "PASS" if passed else "FAIL",
          f"TTFT={ttft} total={elapsed}ms events={sequence} summary={summary}")
    return passed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider", choices=["deepseek", "openai", "all"], required=True)
    choice = parser.parse_args().provider
    logging.disable(logging.CRITICAL)
    sys.path.insert(0, str(ROOT))
    from app.core import config  # 导入时从项目根目录加载 .env
    from app.core.models import ModelProfile

    settings = {
        "deepseek": (config.LLM_API_KEY, config.LLM_MODEL, config.LLM_BASE_URL),
        "openai": (config.OPENAI_API_KEY, config.OPENAI_MODEL_ID, config.OPENAI_BASE_URL),
    }
    failed = False
    for name, (key, model, url) in settings.items():
        if choice not in ("all", name):
            continue
        if not (key or "").strip():
            print(name, "SKIPPED（未配置 Key）")
            continue
        if not model or not url:
            print(name, "FAIL 缺少模型或地址")
            failed = True
            continue
        safe = re.fullmatch(r"[\w./:-]+", model) and not any(k and k in model for k, _, _ in settings.values())
        print(name, "model=" + (model if safe else "[redacted]"))
        profile = ModelProfile(id=name, label=name, model=model, provider=name, api_key=key, base_url=url)
        for tool in (False, True):
            if not probe(profile, tool):
                failed = True
    return int(failed)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        sys.exit(main())
    except Exception:
        print("FAIL 初始化失败，检查配置和依赖")
        sys.exit(1)
