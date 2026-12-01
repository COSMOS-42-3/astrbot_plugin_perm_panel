# AstrBot 指令权限面板（`astrbot_plugin_perm_panel`）

[![AstrBot](https://img.shields.io/badge/AstrBot-%3E%3D4.5.7%2C%3C5-5b8cff)](https://github.com/AstrBotDevs/AstrBot)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a)](./LICENSE)

一个轻量、零依赖的 [AstrBot](https://github.com/AstrBotDevs/AstrBot) 插件，在 AstrBot WebUI 中提供独立的**权限面板**视图，用于可视化管理**所有内置指令与第三方插件指令**的使用权限。

> 直接复用 AstrBot 核心的 `list_commands()` 与 `update_command_permission()`，修改即时生效并写入同一份持久化权限配置（`alter_cmd`），无需重启 AstrBot，不侵入任何其他插件代码。

---

## 功能特性

- **插件全景总览**：卡片化展示所有已加载插件（显示名、内部名、版本、启用状态、指令总数、仅管理员指令数），点击卡片即可筛选对应插件的指令。
- **全量指令检索**：支持展示普通指令、指令组与子指令，支持按指令名、别名、插件名、说明关键字实时搜索，以及按插件、按权限级别组合筛选。
- **四档核心权限独立切换**：完整映射 AstrBot 核心四档权限模型，一键切换并即时同步统计与运行时过滤器。
- **按插件一键批量设置**：支持对单个插件一键执行「全部所有人」或「全部仅管理员」，采用沙箱 iframe 安全弹窗确认；若批量操作出现部分失败，会自动重读最新状态并展示逐条错误明细。
- **零配置 & 浅/深色自适应**：安装启用即可使用，无额外 Python 依赖、无前端第三方 CDN，自动适配 AstrBot 面板的浅色 / 深色主题与移动端窄屏布局。
- **无消息/LLM 钩子开销**：仅注册 3 个受 AstrBot Dashboard JWT 保护的 Web API 与静态视图页面，不影响对话链路、不增加 Token 或缓存损耗。

---

## 权限级别说明

本插件严格遵循 AstrBot 核心 `PermissionTypeFilter` 的实际行为：

| 面板选项 | 核心权限值 | 群聊行为 | 私聊行为 |
| --- | --- | --- | --- |
| **所有人** | `member`（前端传 `everyone`） | 所有成员可用（含 Bot 管理员） | 所有人可用 |
| **群内仅Bot管理员** | `group_admin` | 仅 Bot 管理员可用（**注意：检查的是 AstrBot `admins_id`，并非 QQ 群管理员**） | 放行 |
| **隔离会话成员可用** | `shared_group_admin` | Bot 管理员可用；开启会话隔离（`_session_isolated`）时普通群成员也可用 | 放行 |
| **仅管理员** | `admin` | 仅 Bot 管理员可用 | 仅 Bot 管理员可用 |

> **小提示**：如果希望普通用户触发无权限指令时保持静默（不回复“权限不足”），可在 AstrBot 配置中将 `platform_settings.no_permission_reply` 设为 `false`。

---

## 安装方式

### 方式一：通过 AstrBot WebUI 安装（推荐）

1. 打开 AstrBot 管理面板 → **插件管理** → **安装插件**。
2. 输入本仓库的 GitHub 地址：
   ```text
   https://github.com/COSMOS-42-3/astrbot_plugin_perm_panel
   ```
3. 等待安装完成并确认插件处于**已启用**状态。

### 方式二：手动克隆到插件目录

```bash
cd <AstrBot目录>/data/plugins
git clone https://github.com/COSMOS-42-3/astrbot_plugin_perm_panel.git
```

完成后在 AstrBot 面板重载插件或重启 AstrBot。

---

## 使用方法

1. 登录 AstrBot WebUI。
2. 进入 **插件** → 找到 **指令权限面板** → 点击打开 **权限面板**（英文界面下为 **Permissions**）。
3. 在页面中可以：
   - 点击任意**插件卡片**只看该插件的指令（再次点击取消筛选）；
   - 使用顶部搜索框与下拉筛选框快速定位指令；
   - 点击指令右侧四档分段按钮即时切换单条指令权限；
   - 点击插件卡片右下角「全部所有人」/「全部仅管理员」进行批量设置。

---

## Web API 参考

所有接口均注册在 AstrBot 插件 API 前缀 `/api/plug/astrbot_plugin_perm_panel/` 下，并由 AstrBot Dashboard 的 JWT 鉴权保护：

| 方法 | 路径 | 请求体示例 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/overview` | — | 获取统计摘要、插件列表与全量指令列表 |
| `POST` | `/set_permission` | `{"handler_full_name": "...", "permission": "admin"}` | 设置单条指令权限（支持 `everyone` / `member` / `group_admin` / `shared_group_admin` / `admin`） |
| `POST` | `/set_plugin_permission` | `{"plugin": "builtin_commands", "permission": "admin"}` | 批量设置指定插件下所有指令的权限，返回 `updated` / `total` / `partial` / `failed` |

---

## 目录结构

```text
astrbot_plugin_perm_panel/
├── .astrbot-plugin/
│   └── i18n/
│       ├── zh-CN.json          # 中文视图标题与元信息
│       └── en-US.json          # 英文视图标题与元信息
├── views/
│   └── permissions/
│       ├── index.html          # 权限面板页面
│       ├── app.js              # 面板交互逻辑（Bridge SDK）
│       └── style.css           # 浅/深色自适应样式
├── tests/
│   ├── test_perm_panel.py      # Python 后端单元测试（无需启动 AstrBot）
│   └── test_frontend.cjs       # Node.js 前端交互与沙箱安全回归测试
├── _conf_schema.json           # 插件配置 Schema（零配置）
├── main.py                     # 插件入口与 Web API
├── metadata.yaml               # AstrBot 插件元数据
├── CHANGELOG.md
├── LICENSE
└── README.md
```

---

## 本地测试与开发

仓库自带无外部依赖的离线回归测试，不需要启动真实 AstrBot 服务：

```bash
# 运行 Python 后端与元数据测试
python -m unittest discover -s tests -v

# 运行前端语法与 DOM/Bridge 回归测试（需 Node.js 18+）
node tests/test_frontend.cjs
```

---

## 常见问题

**Q：修改权限后重启 AstrBot 会失效吗？**  
不会。权限写入 AstrBot 核心的 `alter_cmd` 持久化配置，同时立即更新内存中的运行时 `PermissionTypeFilter`。

**Q：为什么禁用状态的插件也会显示在列表里？**  
插件卡片会通过「已启用 / 未启用」徽章标注状态，方便统一查看所有已加载插件及其注册指令。

**Q：直接通过文件管理器打开 `views/permissions/index.html` 为什么提示未检测到桥接？**  
视图需要通过 AstrBot Dashboard 的插件页面桥接（`bridge-sdk.js`）完成鉴权并转发 API 请求，请从 AstrBot WebUI 内打开。

---

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
