# Skybot 演示笔记

## 会话记忆

Skybot 的会话记忆保存在 data/sessions 目录，每个 session_id 一个 JSON 文件，服务重启后可以恢复。

## 工具

- 计算器：local_calculate
- 本地资料检索：local_search_knowledge
- 外部情报：AIHOT 的 MCP 工具（aihot_ 前缀）

## 界面

Web 界面在 /ui，聊天接口是 /chat，页面用卡片展示回答、工具轨迹和资料来源。
