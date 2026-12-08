# AgyPetSquad · 反重力多 AI 协作桌宠

[![代码 MIT](https://img.shields.io/badge/%E4%BB%A3%E7%A0%81-MIT-blue)](NOTICE.md)
[![角色立绘 CC BY-NC-SA 4.0](https://img.shields.io/badge/%E8%A7%92%E8%89%B2%E7%AB%8B%E7%BB%98-CC%20BY--NC--SA%204.0-orange)](assets/characters/LICENSE.md)

为 **Antigravity** 打造的多 AI 协作透明悬浮桌宠插件：**Gemini（氖基米）**作为主桌宠常驻在你的 Antigravity 窗口角落，当你把任务派发给 **Codex**、**Claude** 或 **DeepSeek** 时，像魔法召唤一样把对应搭档叫出来一起进入工作状态，实时展示跨 AI 交接弧线、各家额度与完整任务清单。

---

## 核心特性

- **常驻主桌宠 + 派活召唤机制（Summon）**
  - **氖基米（Gemini）** 默认像桌宠一样无边框透明常驻，不遮挡代码；单击可以摸摸头互动，拖拽可自由摆放位置。
  - 当任务派发给 **Codex / Claude / DeepSeek**（或检测到本机对应 CLI 活跃）时，触发星芒召唤光阵与 `roll_call` 登场报到，随即切入对应工作姿势（写代码、跑命令、画 UI、深度思考、读文件等）。
  - 任务完成后全员欢呼，默认 **15 秒** 后搭档挥手自动退场回到氖基米独自常驻（可在设置中调整退场秒数或切为「全员常驻」模式，也支持一键「集合！」）。
- **悬停左右双翼信息卡**
  - 鼠标放到任意 AI 角色上时：
    - **左侧翼卡**：实时展示该 AI 的额度或余额（Codex 5h/7d 窗口与重置倒计时、Claude 5h/7d 窗口、DeepSeek 官方余额、Gemini 主控本轮统计）。
    - **右侧翼卡**：
      - 悬停在 **Codex / Claude / DeepSeek** 上：显示她当前的任务进展、分配给她的子任务和相关交接记录。
      - 悬停或点击 **氖基米（Gemini 主桌宠）**：展开 **完整全局任务清单 + 进度条 + 交接时间线**，支持一键钉住。
- **自由设置显示的 AI 组合**
  - 在设置面板中可自由勾选启用哪些 AI（`Gemini` 常驻 + 可选 `Codex` / `Claude` / `DeepSeek`），并可配置 DeepSeek API Key 查询余额（仅保存于本地，绝不明文回传前端）。
- **原生透明无边框浮窗（WPF + WebView2）**
  - 通过 Antigravity 官方 Sidecar 机制随插件自动启停，不修改宿主文件、不注入宿主内部进程。
  - 默认仅在 **Antigravity 位于前台** 时自动置顶显示，切走应用自动隐藏；点击 `📌` 或托盘菜单可切换为始终全局置顶。

---

## 快速开发与安装

```powershell
# 1. 安装依赖
npm install

# 2. 编译 Windows 原生透明悬浮窗宿主
npm run build:overlay

# 3. 运行单元测试
npm test

# 4. 本地预览（仅浏览器调试）或启动完整悬浮窗
npm run preview
npm run start:sidecar

# 5. 安装到 Antigravity 插件目录 (~/.gemini/config/plugins/agy-pet-squad)
npm run install:local

# 卸载本地插件
npm run uninstall:local
```

---

## 致谢与授权协议（License & Attribution）

- **项目代码**：采用 **MIT License** 开源。
- **角色立绘与设定**：本插件 `assets/characters/` 目录下的 Gemini、Codex（GPT）、Claude、DeepSeek 角色立绘及设定文案来源于开源项目 **[lokicorvus/crosspet](https://github.com/lokicorvus/crosspet)**，采用 **[知识共享 署名-非商业性使用-相同方式共享 4.0 国际许可协议（CC BY-NC-SA 4.0）](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)**。
  - 完整授权文件与全部原作者署名保留在 [assets/characters/LICENSE.md](assets/characters/LICENSE.md) 与 [NOTICE.md](NOTICE.md) 中：
    - **CrossPet**：[lokicorvus/crosspet](https://github.com/lokicorvus/crosspet) 及贡献者
    - **DeepSeek**：原型「溟月」由 **上善无形** 创作（2025-06，CC BY-NC-SA 4.0）；深蓝女仆鲸鱼娘（「大肥鱼」）由 B 站 **ZipZipPipe** 创作
    - **GPT / Codex**：「御姐白龙」由 B 站 **ZipZipPipe** 创作
    - **Gemini**：社区流行的 Gemini 娘设定（猫耳、异色瞳、四芒星发饰）
    - **Claude**：社区流行的 Claude 娘设定（铜橙色长发、橙花发饰、书）
  - 如基于本项目的角色立绘进行再分发或二次创作，请同样保留上述署名、遵守**非商业性使用**与**相同方式共享（CC BY-NC-SA 4.0）**条款。

> 本项目为非官方社区作品，与 Google、OpenAI、Anthropic、DeepSeek 无隶属或官方合作关系。
