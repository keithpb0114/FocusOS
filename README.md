# FocusOS Desktop v0.1

FocusOS 是一款运行在 Windows 桌面端的 AI 执行护航员，聚焦解决电脑前的**起步困难**与**中途分心**两个高频瞬间。

## 项目状态

当前阶段：**M1 破冰闭环与 SQLite 存储已完成，正在推进 M2 悬浮微条与护航拉回联动**

- 完整产品需求与技术架构设计：[`docs/Win-v0.1/design-proposal-v0.1.md`](docs/Win-v0.1/design-proposal-v0.1.md)
- 核心特性：
  - W1 破冰拆解（三模式入口 + 一问一答低压力梳理 + 两段式确认卡）
  - W2 防卡死再拆细（二段式降维 + 计时流水零丢失重挂载）
  - Windows 桌面短时护航（窗口标题 + 进程名采样 + 温和拉回 + 直连 W2）
  - 极薄 Rust 外壳 + 全 TypeScript 核心（Tauri 2 + React 19 + SQLite）

## 技术栈

| 层次 | 选型 |
| --- | --- |
| 桌面外壳 | Tauri 2（Rust + Edge WebView2） |
| 前端框架 | React 19 + TypeScript + Vite |
| 样式与动效 | Tailwind CSS v4 + motion |
| 状态与校验 | Zustand + Zod |
| 持久化 | SQLite（rusqlite / tauri-plugin-sql） |
| 模型接入 | DeepSeek API（deepseek-chat） |

## 分阶段实施里程碑

| 里程碑 | 核心交付内容 | 状态 |
| --- | --- | --- |
| **M0** | Tauri 2 底座初始化 + 三项技术验证（无焦点悬浮窗 / SetForegroundWindow / 代码签名调研） | ✅ 已完成 |
| **M1** | SQLite 存储 + W1/W2 破冰闭环 + 卡片裂变动效 | ✅ 已完成 |
| **M2** | 悬浮微条 + 护航拉回联动 + Windows 凭据管理器 | 进行中 |
| **M3** | 长期大目标模式 + 执行偏好记忆 + 其余动效 | 待启动 |
| **M4** | Windows 安装包 + 10–20 人内测 | 待启动 |

## 文档索引

- [完整设计方案](docs/Win-v0.1/design-proposal-v0.1.md)：产品需求、核心业务流程、架构设计、实施里程碑
- [Agent 协作与工程约束](AGENTS.md)：多 Agent 研发流水线、架构分层边界与红线

## 快速启动

```bash
npm install
npm run dev        # 浏览器开发态（无需原生窗口即可调试前端）
npm run tauri:dev  # 启动 Windows 原生桌面端
npm run test       # 运行单元测试
```

## 开发前置条件

- Rust（MSVC 工具链）+ Microsoft Visual Studio C++ Build Tools
- Node.js 24.18.1 + npm 11.16.0
- Windows 10/11 + WebView2 运行时

---

**本仓库已清空历史基线，仅保留设计文档，准备从 M0 重新开始实施。**
