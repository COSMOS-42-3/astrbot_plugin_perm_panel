# Changelog

All notable changes to this project will be documented in this file.

## [1.0.0] - 2026-11-28

### Added
- 独立 AstrBot WebUI 插件视图（`views/permissions`）及中英文国际化配置（`.astrbot-plugin/i18n/{zh-CN,en-US}.json`）。
- 插件总览卡片（名称、版本、启用状态、指令数、仅管理员数）与点击筛选。
- 全量指令列表（支持指令组、子指令、别名、冲突与禁用标签），支持搜索与按插件/权限筛选。
- 完整支持 AstrBot 核心四档权限独立切换：`member`（所有人）、`group_admin`（群内仅Bot管理员）、`shared_group_admin`（隔离会话成员可用）、`admin`（仅管理员）。
- 按插件批量设置权限，内置 iframe 沙箱安全的自定义确认弹窗、防重复提交、状态自动重读与逐条失败明细展示。
- 离线 Python + Node.js 自动化单元测试与 GitHub Actions CI 工作流。
