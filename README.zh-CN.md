<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
  <img src="assets/logo.svg" alt="agy-cua-desktop logo" width="84" />
</picture>

# agy-cua-desktop

**面向 Google Antigravity 的「脚本优先、后台优先」桌面自动化插件**

[![版本](https://img.shields.io/github/v/tag/Nodifferentiable/agy-cua-desktop?label=version&sort=semver&style=flat-square&color=38BDF8&labelColor=0F172A)](CHANGELOG.md)
[![CI](https://img.shields.io/github/actions/workflow/status/Nodifferentiable/agy-cua-desktop/ci.yml?branch=main&label=CI&style=flat-square&logo=githubactions&logoColor=white&labelColor=0F172A)](https://github.com/Nodifferentiable/agy-cua-desktop/actions/workflows/ci.yml)
[![GitHub Stars](https://img.shields.io/github/stars/Nodifferentiable/agy-cua-desktop?style=flat-square&color=FACC15&labelColor=0F172A)](https://github.com/Nodifferentiable/agy-cua-desktop/stargazers)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-22C55E?style=flat-square&logo=node.js&logoColor=white&labelColor=0F172A)](#快速开始)
[![零运行期依赖](https://img.shields.io/badge/runtime%20deps-0-38BDF8?style=flat-square&labelColor=0F172A)](#架构原理)
[![支持平台](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748B?style=flat-square&labelColor=0F172A)](#快速开始)
[![MIT 协议](https://img.shields.io/badge/license-MIT-22C55E?style=flat-square&labelColor=0F172A)](LICENSE)

[English](README.md) · 简体中文 · [快速开始](#快速开始) · [架构原理](#架构原理) · [5 级脚本快车道](#5-级脚本优先工作流) · [工具全景目录](#工具全景目录) · [Turbo 安全模型](#turbo-模式安全模型) · [排障与结构](#目录结构与跨平台排障) · [更新日志](CHANGELOG.md)

</div>

<br />

**`agy-cua-desktop`** 基于官方开源的 **[Cua Driver](https://cua.ai/docs/cua-driver)**（`0.35.2+`），专为 **Google Antigravity**（Desktop 2.0、CLI `agy` 与 IDE）深度打磨。相比直接裸接 `cua-driver mcp`，它通过**毫秒级零截图 COM 内省（`desktop_fast_context`）**、**2 层精细工具裁剪与 Schema 瘦身**、**`cua-operator` 子代理多模态隔离**以及 **原生 `PreToolUse` 双层风控**，在保持你正常打字不抢焦点的前提下，大幅提升任务速度并消除 `Turbo` 模式下的失控风险。

| Eager 工具 Schema 体积 | 主会话截图污染 | 资源管理器 / Office 读取 | `Turbo` 模式风控 |
| :---: | :---: | :---: | :---: |
| **7 个 Eager（`158–326` 字符）**<br><sub>彻底修复 `get_window_state` 超 `4096` 字符被丢弃</sub> | **0**<br><sub>图像循环隔离在 `cua-operator` (`flash`)</sub> | **`<150 ms` COM**<br><sub>`desktop_fast_context` 零截图直读</sub> | **零手动配置**<br><sub>`PreToolUse` 强制二次确认 + 自指/凭据双禁</sub> |

## 快速开始

**环境要求：Node.js >= 20** + 官方 **[Cua Driver](https://cua.ai/docs/cua-driver)**（使用 `--with-driver` 可自动安装并配置后台守护服务）。

### 一行命令安装（推荐）

**Windows（PowerShell）：**
```powershell
# 仅安装插件
irm https://raw.githubusercontent.com/Nodifferentiable/agy-cua-desktop/main/install.ps1 | iex

# 插件 + 官方 Cua Driver 一并安装（含 Windows 后台自启）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Nodifferentiable/agy-cua-desktop/main/install.ps1))) --with-driver
```

**macOS / Linux：**
```bash
# 仅安装插件
curl -fsSL https://raw.githubusercontent.com/Nodifferentiable/agy-cua-desktop/main/install.sh | sh

# 插件 + 官方 Cua Driver 一并安装
curl -fsSL https://raw.githubusercontent.com/Nodifferentiable/agy-cua-desktop/main/install.sh | sh -s -- --with-driver
```

**全平台通用（GitHub `npx`）：**
```bash
npx -y github:Nodifferentiable/agy-cua-desktop install --with-driver
```

> [!TIP]
> **已在 Antigravity Desktop 开启 `Turbo` 模式？** 你不需要在 **Settings → General → Tool permissions** 手动填写任何规则！插件内置的 `hooks.json`（`PreToolUse`）与 `policy.ts` 会自动放行常规操作，仅在 `kill_app` 或支付/永久删除等高危操作时弹出原生确认卡。

<details>
<summary>更多安装方式（本地克隆、按项目仓库共享、独立 MCP 客户端、<code>agy</code> CLI、让 Antigravity 自动安装）</summary>

#### 本地克隆安装（全平台通用）
```bash
git clone https://github.com/Nodifferentiable/agy-cua-desktop.git
cd agy-cua-desktop
node scripts/install.mjs install --with-driver
```

#### 按项目安装（团队仓库共享）
仅安装到指定仓库的 `.agents/plugins/agy-cua-desktop`：
```bash
node scripts/install.mjs install --project /path/to/your-repo
```

#### 独立纯 MCP 服务（Claude Code、Codex、Cursor 等）
```json
{
  "mcpServers": {
    "agy-cua-desktop": {
      "command": "npx",
      "args": ["-y", "github:Nodifferentiable/agy-cua-desktop", "mcp"]
    }
  }
}
```
运行 `npx -y github:Nodifferentiable/agy-cua-desktop mcp-config` 可直接输出配置片段。

#### 使用 `agy` 官方 CLI 安装
```bash
agy plugin install /path/to/agy-cua-desktop
agy plugin enable agy-cua-desktop
```

#### 直接让 Antigravity 自动安装
```text
请将 https://github.com/Nodifferentiable/agy-cua-desktop.git 克隆到 ~/.gemini/config/plugins/agy-cua-desktop，运行 `node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs install --with-driver`，并用 doctor 验证状态。
```

</details>

## 架构原理

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-zh-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-zh-light.svg" />
    <img alt="agy-cua-desktop 5 级脚本优先快车道与双层风控架构图" src="assets/architecture-zh-light.svg" width="100%" />
  </picture>
</p>

### 与官方教程方案对比

| 维度 | 官方裸装 `cua-driver mcp` | 官方 Python/TS SDK 脚本 | `agy-cua-desktop` `v0.2.0` |
| :--- | :--- | :--- | :--- |
| **底层驱动引擎** | 官方 `cua-driver` | 官方 `cua-driver` | **同一个官方 `cua-driver`** |
| **`get_window_state` 稳定性** | **4,656 字符** *(超 4,096 上限会被静默丢弃)* | 手写调用 | **305 字符** *(高密度精简，100% 稳定加载)* |
| **桌面功能完整度** | 50+ 工具全量混杂 | 代码硬编码砍至 ~12 个 *(缺双击/拖拽/放大)* | **7 Eager + 45 Lazy** *(100% 桌面 + 本地浏览器)* |
| **资源管理器 / Office 获取** | 慢速走 UIA 树 + 截图 | 慢速走 UIA 树 + 截图 | **`<150 ms` `desktop_fast_context` COM 瞬时直读** |
| **Windows 守护进程发现** | 裸启动易在受限子进程丢窗口 | 需另起脚本 | **自动探测并挂载 `\\.\pipe\cua-driver` 管道** |
| **主会话上下文与费用** | 截图直接塞爆主会话缓存 | 独立循环 + 额外 API 按量扣费 | **隔离进 `cua-operator` (`flash`)，0 额外 API 费用** |
| **`Turbo` 模式风控** | 无自指/密码库/金融点击防护 | 仅靠提示词自觉 | **内置 `PreToolUse` `force_ask` + 桥接硬红线** |

## 5 级脚本优先工作流

通过 [AGENTS.md](rules/AGENTS.md) 与 [SKILL.md](skills/cua-desktop/SKILL.md)，Antigravity 会按由快到慢的优先级自动决策：

| 层级 | 耗时 | 手段 | 典型场景 |
| :---: | :---: | :--- | :--- |
| **Tier 0** | `<20 ms` | 直接 `read_file` / `agy-fast` / SQLite / OpenXML | 读写代码、配置、日志、`.xlsx`、`.docx`、数据库 |
| **Tier 1** | `<150 ms` | **`desktop_fast_context`** + PowerShell COM / CLI | 获取在屏窗口及自指/凭据标记（全平台支持），并直读资源管理器路径、高亮选中文件、活动 Excel/Word/PPT 文档名与剪贴板格式摘要 *（COM 瞬时探测为 Windows 原生加速，macOS/Linux 自动走 Tier 2/3 AX/AT-SPI）* |
| **Tier 2** | `0` 截图 | **`run_script`** (`app.query`) & **`run_steps`** | 单轮批处理填表、条件循环、按控件语义角色/名称后台点击 |
| **Tier 3** | `0` 截图 | **`get_window_state`** (`include_screenshot: false, since: "latest"`) | 刷新 `element_token` 或用 `query: "kw1|kw2"` 读取增量 Diff 子树 |
| **Tier 4** | 兜底 | **`zoom`** + **`foreground_fallback: true`** / Lazy **`browser_*`** | 无 UIA 节点的 Canvas/自绘软件、顽固不收后台消息的窗口，或本机已登录 Chrome/Edge 标签页 |

## `Turbo` 模式安全模型

专为 **`Turbo`** 模式与 Windows `RunLevel=Highest` 守护进程设计（审计细则见 [SECURITY.md](SECURITY.md)）：

1. **自指保护（防越权自修改）**：严禁对 `Antigravity` 与 `cua-driver` 自身进程执行任何点击、键盘、菜单或 `kill_app` 操作。
2. **凭据库与 UAC 读写双禁**：针对 `1Password`、`Bitwarden`、`KeePass`、`consent.exe`（UAC）、`CredentialUIBroker` 禁止截图、读取与点击；普通窗口中 `is_password: true` 控件值自动脱敏为 `[REDACTED_PASSWORD]`。
3. **高危不可逆动作强制确认（`force_ask`）**：即使处于 **`Turbo`** 免批模式，`PreToolUse` 钩子遇到 `kill_app` 或控件名命中“支付/付款/转账/永久删除/清空回收站/格式化”时，仍强制弹出一次原生确认卡。
4. **视觉提示词注入隔离**：`cua-operator` 子代理强制 `commandExecutionPolicy: off`，看屏读取外部文本不会诱导执行高危终端命令。
5. **鼠标防撞避让、一键急停与审计**：前台回退前通过 `get_cursor_position` 检测 `120 ms` 鼠标位移，若你在动鼠标则礼貌退避（`user_cursor_active_deferred`）；随时可用 `desktop_panic_stop` 或 `panic` 命令一键撤销全部会话；操作元数据写入 `${PLUGIN_DATA}/audit.jsonl`（512 KB 环形日志）。

## 日常用法与命令行配置

### 对话常用提示词示例

- **不看屏幕直接处理当前打开文件**：*“看一下我现在资源管理器里选中的是什么文件，直接用脚本帮我整理一下（优先 `desktop_fast_context`）。”*
- **后台操作桌面客户端**：*“委派 `cua-operator` 在后台帮我把这几条数据录入桌面端窗口，我在忙别的事，不要抢我鼠标。”*
- **操作本机已登录浏览器**：*“用本地已经登录好的 Chrome 标签页帮我查一下后台订单状态（不要新开无痕浏览器）。”*
- **紧急制动**：*“立刻停止所有桌面自动化操作（调用 `desktop_panic_stop`）。”*

### 终端配置与运维命令

```powershell
# 全面体检（Cua Driver、管道、Hooks、策略状态）
node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs doctor

# 查看或切换策略模式（默认 smart；可切 strict-background 纯后台或 unrestricted）
node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs config --show
node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs config --mode strict-background --browser off
node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs config --reset

# 终端一键急停（立即撤销全部 Cua 会话与光标）
node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs panic
```

| 配置项（`~/.gemini/config/agy-cua-desktop.json`） | 环境变量覆盖 | 默认值 | 可选值 |
| :--- | :--- | :---: | :--- |
| `policyMode` | `AGY_CUA_POLICY_MODE` | `"smart"` | `"smart"` · `"strict-background"` · `"unrestricted"` |
| `enableBrowserTools` | `AGY_CUA_ENABLE_BROWSER_TOOLS` | `true` *(smart 下)* | `true` · `false` |
| `textOnly` | `AGY_CUA_TEXT_ONLY` | `false` | `true` · `false` |
| `maxTextBytes` | `AGY_CUA_MAX_TEXT_BYTES` | `28672` | `2048..262144` |
| `collisionCheckMs` | `AGY_CUA_COLLISION_CHECK_MS` | `120` | `0..1000` |
| `socket` | `AGY_CUA_SOCKET` | 自动探测 | 例如 `\\.\pipe\cua-driver` |

## 工具全景目录

连接 `cua-driver` 后，插件自动划分暴露 **7 个常驻核心 Eager 工具** + **45 个按需加载 Lazy 工具**（按当前系统与策略动态裁剪，永久禁用 `shell_execute` 与 `install_extension`）：

| 工具 / 分组 | 层级 | 核心职责 |
| :--- | :---: | :--- |
| `desktop_doctor` | Eager | 诊断 `cua-driver` 路径、守护进程管道/自启、Hooks 与当前策略状态 |
| `desktop_fast_context` | Eager | 零截图枚举窗口（含 `self`/`vault` 保护标记）+ Windows 资源管理器/Office/剪贴板 COM 直读 |
| `list_windows` | Eager | 枚举在屏或后台窗口列表（`pid`、`window_id`、`app_name`、`title`、`bounds`） |
| `get_window_state` | Eager | 读取紧凑 UIA 控件树（支持 `since:"latest"` 增量 Diff、`query:"a\|b"` 过滤、可选截图；精简至 `305` 字符） |
| `run_steps` | Eager | 单次批处理执行 `1..64` 个桌面步骤（支持 `wait_for`/`expect`/`observe`/`foreground_fallback`） |
| `run_script` | Eager | 在 Cua Driver 沙盒单轮执行无头 JS（`cua.getApp`、`app.query` 循环与条件判断） |
| `verify_state` | Eager | 无截图断言验证 `1..8` 条窗口或控件状态谓词 |
| 键鼠与窗口管理 | Lazy | `click`、`double_click`、`right_click`、`drag`、`set_value`、`type_text`、`press_key`、`hotkey`、`scroll`、`invoke_menu`、`launch_app`、`kill_app`、`set_window_frame` 等 |
| 本机已登录浏览器（`browser_*`） | Lazy | 直接操作你已登录的本地 Chrome/Edge 标签页（`browser_prepare`、`get_browser_state`、`browser_click`、`browser_type`、`browser_navigate`、`browser_download` 等） |
| 视觉定位与会话生命周期 | Lazy | `zoom`、`parse_visual_regions`、`get_accessibility_tree`、`start_session`/`end_session`、`get_guide` |
| `desktop_panic_stop` | Lazy | 紧急制动开关：立即执行 `cua-driver revoke --all` 并重置桥接连接 |

## 目录结构与跨平台排障

```text
agy-cua-desktop/
├── plugin.json                # Antigravity 插件清单
├── mcp_config.json            # 2 层 MCP 服务配置（7 个 Eager 工具）
├── hooks.json                 # 适配 Turbo 的多路径 PreToolUse 钩子加载器
├── src/ 与 dist/              # TypeScript 源码与零依赖单文件 ESM 产物
├── rules/AGENTS.md            # 常驻 5 级脚本优先路由规则
├── agents/cua-operator.md     # flash 多模态隔离子代理（commandExecutionPolicy: off）
├── skills/cua-desktop/        # 按需技能指引与原生 YAML 策略参考
├── scripts/install.mjs        # CLI 运维入口（install/update/uninstall/doctor/config/panic/mcp）
└── install.ps1 / install.sh   # 跨平台一键安装脚本
```

- **Windows（枚举不到窗口或管道不可达）**：执行 `cua-driver autostart enable ; cua-driver autostart kick`，随后运行 `node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs doctor` 确认 `\\.\pipe\cua-driver` 已就绪。
- **macOS（缺少 UIA 树或截图权限）**：运行 `cua-driver permissions grant`，在系统设置中为终端 / Cua Driver 开启「辅助功能」与「屏幕录制」权限。
- **Linux（无法捕获桌面）**：确保在已激活的 X11 / XWayland 桌面会话内启动 `cua-driver serve`。
- **更新与卸载**：执行 `node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs update` 更新（自动保留你的自定义 `rules/AGENTS.local.md`），执行 `uninstall` 即可干净卸载。

## 参与贡献、安全与开源协议

- 研发协作与发版流程：[CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md)
- 安全模型与两分钟供应链自查：[SECURITY.md](SECURITY.md)
- 底层驱动：[Cua Driver 官方文档](https://cua.ai/docs/cua-driver) · 基于 [MIT License](LICENSE) 开源
