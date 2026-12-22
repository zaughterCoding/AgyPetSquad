# AgyPetSquad · 反重力多 AI 协作桌宠

[![代码 MIT](https://img.shields.io/badge/%E4%BB%A3%E7%A0%81-MIT-blue)](LICENSE)
[![角色立绘 CC BY-NC-SA 4.0](https://img.shields.io/badge/%E8%A7%92%E8%89%B2%E7%AB%8B%E7%BB%98-CC%20BY--NC--SA%204.0-orange)](assets/characters/LICENSE.md)
![平台 Windows](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%2010%20%2F%2011-0078d4)

住在 **Antigravity（反重力）** 窗口里的桌宠小队。**氖基米（Gemini）** 常驻陪你写代码；当 Gemini 把活派给 **Codex** 或 **Claude** 时，对应的搭档会被召唤出场，干活、交接、收工庆祝，然后挥手退场。

![四位搭档协作、查看额度、任务清单与收工庆祝](docs/images/demo.webp)

<sub>动图为宣传片片段：反重力界面是实机截图，桌宠为后期合成，项目与额度均为示例数据。</sub>

## 能做什么

- **派活即召唤**：搭档带着登场动画出现，并按实际进展切换姿势（写代码、跑命令、画界面、读文件……）。任务完成后全员庆祝，默认 15 秒后退场。
- **额度一眼可见**：鼠标悬停在角色上，查看 Codex / Claude 的 5 小时与 7 天余量、DeepSeek 余额。
- **一张任务清单**：总览与清单面板显示进度、子任务和交接时间线，可以钉住；多个项目互相隔离。
- **真的是桌宠**：单击摸头，可以戳、拖拽、甩出去，也可以贴边躲起来；久不理她会打瞌睡。
- **不碰宿主**：以 Antigravity 的 Sidecar 方式运行，不修改也不注入 Antigravity。

![悬停查看额度](docs/images/quota-cards.webp)

![总览与任务清单面板](docs/images/panels.webp)

## 环境要求

| 需要 | 用途 | 必需 |
|---|---|---|
| Windows 10 / 11（x64） | 悬浮窗是 WPF 程序，暂不支持 macOS / Linux | 是 |
| Antigravity 桌面端 | 插件的宿主 | 是 |
| [Node.js](https://nodejs.org/) 20 或更高 | 安装脚本和 MCP 服务 | 是 |
| [.NET 桌面运行时](https://dotnet.microsoft.com/download/dotnet) 7 或更高（推荐 8） | 运行悬浮窗 | 是 |
| WebView2 运行时 | 渲染角色；Windows 11 自带 | 是 |
| [Codex CLI](https://github.com/openai/codex)，已登录 | 派活给 Codex、显示额度 | 可选 |
| [Claude Code CLI](https://code.claude.com/docs)，已登录 | 派活给 Claude、显示额度 | 可选 |
| DeepSeek API Key | 只用于查询余额 | 可选 |

没有 Codex 或 Claude 也能用：氖基米照常陪伴，召唤演示也能播放，只是没有真实的派活和额度。

## 安装

1. 从 [Releases](https://github.com/zaughterCoding/AgyPetSquad/releases) 下载 `agy-pet-squad-v*-win-x64.zip`，**完整解压**。
2. 双击 `install.bat`，插件会装到 `%USERPROFILE%\.gemini\config\plugins\agy-pet-squad`。
3. 重启 Antigravity，氖基米会出现在窗口右下角。

如果没有出现，请在 Antigravity 的「自定义项 → 已安装」里确认 AgyPetSquad 已启用。

**更新**：先完全退出 Antigravity，再运行新版的 `install.bat`。你自己换过的角色立绘会保留。
**卸载**：先退出 Antigravity，再在解压目录里运行 `node scripts/install-local.mjs --uninstall`。

## 第一次使用

**先看演示**：在 Antigravity 里对 Gemini 说——

> 启动 4-AI 召唤协作演示

四位搭档会依次登场、交接、庆祝。这一步只播放动画，不会调用任何 AI，也不消耗 Codex / Claude 额度。

**再真正派活**，例如：

> 用 Codex 给这个项目加上深色模式，你负责规划和验收

> 你来统筹：后端交给 Codex，前端交给 Claude

Gemini 会读取插件自带的 skill 来派活并汇报进度。没有触发时，直接点名 skill 即可，比如「用 codex-bridge 来做」。

| 自带 skill | 适合 |
|---|---|
| `codex-bridge` | Gemini 规划与验收，Codex 写代码 |
| `claude-bridge` | Gemini 规划与验收，Claude 写代码 |
| `dual-ai-orchestrator` | Codex 主攻后端、Claude 主攻前端；开工前会询问模型与推理强度，完工后汇报额度消耗 |

> 派活会消耗你自己的 Codex / Claude 订阅额度，并允许它们修改当前工作区的文件。建议在 Git 仓库中使用，方便检查和回退。

**常用操作**

| 操作 | 效果 |
|---|---|
| 悬停 | 查看额度，打开面板 |
| 单击 / 双击 | 摸头 / 听她吐槽 |
| 拖拽 | 换位置，拖到边缘可贴边 |
| 右键 | 菜单与设置：显示哪些搭档、退场秒数、大小、DeepSeek Key |
| 托盘图标 | 显示/隐藏、全局置顶、集合、排队、重置位置 |

## 工作原理

```mermaid
flowchart LR
  U[你] --> G[Gemini / Antigravity]
  G -- 读取 skill --> C["codex exec / claude -p"]
  G -- MCP 工具上报 --> S[(本地状态)]
  C -- 写入本地会话记录 --> W[后台监听]
  W --> S
  S --> P[桌宠悬浮窗]
```

桌宠靠两条互补的路知道发生了什么：

1. **skill 主动上报**：Gemini 按 skill 派活，同时通过 MCP 工具汇报计划、交接和验收。任务清单与进度来自这里。
2. **后台自动监听**：插件读取 Codex 和 Claude 的本地会话记录，发现非交互式派活（`codex exec`、`claude -p`）就召唤对应搭档。即使 Gemini 忘了上报，搭档也会出场，但不会有任务清单。

两点限制：

- 你自己在终端里和 Codex / Claude 交互式聊天，**不会**触发召唤，这是有意为之。
- **DeepSeek 没有自动监听，也没有自带的派活 skill**，目前只会在演示、手动召唤或通过 MCP 上报时出场。

## 隐私

所有状态都保存在本机，插件没有自己的服务器，也不收集统计数据。后台服务只监听 `127.0.0.1`。

| 读取什么 | 为什么 | 会发到哪里 |
|---|---|---|
| `~/.codex/sessions` | 判断 Codex 是否在干活、读取额度 | 不外发 |
| `~/.claude/projects` | 判断 Claude 是否在干活 | 不外发 |
| `~/.claude/.credentials.json` | 查询 Claude 额度 | 令牌仅发送给 `api.anthropic.com` |
| DeepSeek API Key（可选） | 查询余额 | 仅发送给 `api.deepseek.com` |
| `agy` CLI 的 `/usage` | 查询 Gemini 额度 | 由 `agy` 自行处理 |

DeepSeek API Key 以**明文**保存在 `~/.gemini/antigravity/plugin_data/agy-pet-squad/settings.json`，也可以改用环境变量 `DEEPSEEK_API_KEY`。

## 常见问题

<details><summary><b>看不到氖基米</b></summary>

- 她贴附在 Antigravity 窗口上，窗口最小化时会一起隐藏。
- 看看系统托盘有没有 AgyPetSquad 图标：有的话，右键选「重置窗口位置」。
- 没有托盘图标，通常是缺少 .NET 桌面运行时。双击插件目录里的 `overlay-host\dist\PetWorkflowOverlay.exe`，缺运行时的话 Windows 会提示下载。
</details>

<details><summary><b>派活了，但搭档没出场</b></summary>

- 确认在右键菜单的设置里没有隐藏她。
- 确认 `codex` / `claude` 命令能在终端里正常运行，且已登录。
- 刚被你手动请走的搭档，要等下一次新派活才会回来。
</details>

<details><summary><b>Claude 显示「令牌已到期」</b></summary>

使用一次 Claude CLI，它会自动续期，额度随后恢复。如果提示「请重新登录」，在终端运行 `claude` 并登录。
</details>

<details><summary><b>安装时提示桌宠正在运行</b></summary>

完全退出 Antigravity（包括托盘），再运行安装。
</details>

<details><summary><b>占用多少资源</b></summary>

悬浮窗由 WebView2 渲染，内存占用约数百 MB。空闲时动画会间歇停下；播放动画时会有短暂的 CPU / GPU 占用。Antigravity 最小化后几乎不占 CPU。
</details>

## 从源码构建

另外需要 [.NET SDK](https://dotnet.microsoft.com/download/dotnet) 7 或更高。

```powershell
git clone https://github.com/zaughterCoding/AgyPetSquad.git
cd AgyPetSquad
npm install
npm run build:overlay
npm test
npm run install:local
```

| 命令 | 作用 |
|---|---|
| `npm run preview` | 只启动本地服务，在浏览器里调试界面 |
| `npm run start:sidecar` | 不经过 Antigravity 直接启动服务和悬浮窗 |
| `npm run package` | 在 `release/` 生成可分发的安装包 |
| `npm run uninstall:local` | 卸载本地插件 |

| 目录 | 内容 |
|---|---|
| `skills/` | 教 Gemini 派活并上报进度的 skill |
| `mcp/` | Gemini 调用的 MCP 工具 |
| `sidecars/overlay/` | 后台服务：状态推送、会话监听、额度查询 |
| `overlay-host/` | WPF + WebView2 透明悬浮窗 |
| `ui/` | 桌宠与面板界面 |
| `shared/` | 状态、设置、额度等共用逻辑 |

欢迎提交 Issue 和 PR。反馈问题时，请附上 Windows 与 Antigravity 版本；截图前记得遮住项目名和额度。

---

## 灵感来源

本项目的灵感来自 **[KCFindstr/hagemi-pet-agy](https://github.com/KCFindstr/hagemi-pet-agy)**，一只住在 Antigravity 窗口里的 Gemini 猫娘桌宠。摸头与戳一戳的情绪反应、拖拽甩出、摇晕、贴边探头、悬停看额度等玩法和效果都借鉴了它，其中拖拽与抛掷的手感参数移植自它的代码（MIT License）。

AgyPetSquad 在此基础上把重心放在多 AI 协作：派活时召唤 Codex、Claude 等搭档，并展示交接、验收与任务进度。感谢原作者的创意与开源！

## 致谢与授权协议（License & Attribution）

- **项目代码**：采用 **[MIT License](LICENSE)** 开源。
- **角色立绘与设定**：本插件 `assets/characters/` 目录下的 Gemini、Codex（GPT）、Claude、DeepSeek 角色立绘及设定文案，以及 `docs/images/` 中包含这些角色的图片，来源于开源项目 **[lokicorvus/crosspet](https://github.com/lokicorvus/crosspet)**，采用 **[知识共享 署名-非商业性使用-相同方式共享 4.0 国际许可协议（CC BY-NC-SA 4.0）](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)**。
  - 完整授权文件与全部原作者署名保留在 [assets/characters/LICENSE.md](assets/characters/LICENSE.md) 与 [NOTICE.md](NOTICE.md) 中：
    - **CrossPet**：[lokicorvus/crosspet](https://github.com/lokicorvus/crosspet) 及贡献者
    - **DeepSeek**：原型「溟月」由 **上善无形** 创作（2025-06，CC BY-NC-SA 4.0）；深蓝女仆鲸鱼娘（「大肥鱼」）由 B 站 **ZipZipPipe** 创作
    - **GPT / Codex**：「御姐白龙」由 B 站 **ZipZipPipe** 创作
    - **Gemini**：社区流行的 Gemini 娘设定（猫耳、异色瞳、四芒星发饰）
    - **Claude**：社区流行的 Claude 娘设定（铜橙色长发、橙花发饰、书）
  - 如基于本项目的角色立绘进行再分发或二次创作，请同样保留上述署名、遵守**非商业性使用**与**相同方式共享（CC BY-NC-SA 4.0）**条款。

> 本项目为非官方社区作品，与 Google、OpenAI、Anthropic、DeepSeek 无隶属或官方合作关系。
