# FocusOS

FocusOS 是一款面向 Windows 电脑的 **AI 执行护航员**，专门用来解决工作和学习时最难熬的两个瞬间：**面对任务迟迟开不了头**，以及**做着做着就分心刷别的去了**。

> 当前进度：核心功能（M0–M3）已开发完成，正在准备 M4 安装包与小规模内测。

## 它能帮你做什么

- **先聊懂你、再拆出可落地的多尺度路线图**：支持「眼前的事 / 长期目标 / 理清思绪」三类场景与规划箱三大独立目录。面对复杂长期目标，AI 会先用情景勾选、工时滑块、现实取舍对比等动态交互卡片和你聊清起点与时间账，再给出带周次跨度、过关标准与每日节奏的路线图，支持继续来回商量，确认后才会保存。
- **常驻「理清思绪」AI 聊天室**：脑子一团乱麻时直接和 AI 自由对话卸压；聊透聚焦出方向后，可一键带着完整上下文转入「眼前的事」或「长期目标」开始规划。
- **做一半卡壳？一键再拆细**：遇到阻力想放弃时，可以把当前这一步继续降维拆成 2–3 个更轻的小步，而且不会丢掉已经专注的计时记录。
- **桌面悬浮微条 + 温和分心提醒**：专注时可以收起主窗口，只在屏幕一角留一条极轻的悬浮微条；当你主动开启护航提醒且中途切去无关窗口时，它会温和把你拉回当前步骤，不强制锁屏、不打扰隐私（窗口标题仅在本地内存比对，不落盘也不上传）。
- **数据完全留在本地**：所有任务记录、计时账本与 AI 总结的执行偏好记忆都只存在你自己的电脑上，记忆随时可以查看、修改或清空。

---

## 拉取代码后怎么启动

拉取仓库后，按你的需求选择下面任意一种方式即可。**不需要提前创建 `.env` 文件，也不需要手动建数据库**，软件启动时会自动初始化；想体验 AI 拆解时，打开界面后在「设置」里填入你自己的 DeepSeek API Key 即可。

```bash
git clone https://github.com/keithpb0114/FocusOS.git
cd FocusOS
npm install
```

### 方式一：浏览器快速运行（最省事，适合体验界面或调试前端）

只需安装 **Node.js**（推荐 `24.x`），无需安装 Rust 或 C++ 编译工具：

```bash
npm run dev
```

启动后在浏览器打开 `http://127.0.0.1:1420` 就能直接使用。  
*注：浏览器模式使用浏览器本地存储，不包含桌面悬浮微条、系统托盘和窗口分心检测。*

### 方式二：运行完整的 Windows 桌面端（推荐）

如果你想体验完整的桌面应用（悬浮微条、托盘常驻、分心轻提醒、Windows 系统凭据保存），需要先准备好 Windows 桌面编译环境：

1. **系统**：Windows 10 / 11（Windows 11 自带 Edge WebView2，Windows 10 若缺少可从微软官网安装 WebView2 运行时）
2. **Node.js**：推荐 `24.x`
3. **Rust 工具链**：安装 [rustup](https://rustup.rs/)，按默认提示安装 MSVC 工具链即可
4. **C++ 编译工具**：安装 [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)，安装时勾选 **「使用 C++ 的桌面开发」**

环境装好后，有两种桌面运行方式：

- **直接启动桌面端（开发模式）**：
  ```bash
  npm run tauri:dev
  ```
  > 首次运行会自动编译底层 Rust 依赖，通常需要几分钟，之后再次启动就会很快。

- **打包成可安装的桌面软件**：
  ```bash
  npm run tauri:build
  ```
  打包完成后，安装包会生成在 `src-tauri/target/release/bundle/` 目录下（包含 `nsis/` 下的 `.exe` 安装包和 `msi/` 下的 `.msi` 安装包），双击即可像普通软件一样安装使用。

---

## 常用开发命令

```bash
npm run typecheck  # TypeScript 类型检查
npm run test       # 运行单元测试
npm run build      # 构建前端静态产物
npm run eval:ai    # 运行 AI 离线场景评测（需先在终端设置环境变量 DEEPSEEK_API_KEY）
```

## 技术栈

Tauri 2（Rust + WebView2）· React 19 + TypeScript + Vite · Tailwind CSS v4 + Motion · Zustand + Zod · SQLite · DeepSeek API

## 更多文档

- [完整产品需求与架构设计](docs/Win-v0.1/design-proposal-v0.1.md)
- [自适应规划工作流与 AI 记忆方案（v0.1）](docs/Win-v0.1/agent-harness-and-skills-v0.1.md)
- [深度教练对话、智能积木画布与多尺度规划（v0.2）](docs/Win-v0.2/intelligent-planning-and-ui-v0.2.md)
- [架构全景与蓝图文档](docs/architecture/README.md)
- [协作者与 Agent 研发约束](AGENTS.md)
