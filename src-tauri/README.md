# FocusOS 极薄 Rust 外壳预留目录（`src-tauri/`）

## 1. 架构定位
FocusOS v0.1 采用「**极薄 Rust 外壳 + 全 TypeScript 核心 + 双轨适配**」架构：
- **Slice 1 浏览器开发态优先**：当前阶段通过 `npm run dev`（Vite 开发服务器与 `/api/deepseek` 代理）及浏览器本地持久化跑通主干工作流，**不初始化 `Cargo.toml`，也不依赖本地安装 `rustc` 或 `cargo`**。
- **零侵入双轨切换**：全部业务领域、工作流状态机、确认网关与 React UI 均位于 `src/` TypeScript 层，通过 `src/adapters/` 在浏览器开发态与未来 Tauri 2 桌面原生运行态之间无感切换。

## 2. 当前预留资产
- `migrations/001_init.sql`：完整定义 7 张核心 SQLite 表（`goals`、`stages`、`tasks`、`micro_steps`、`schedule_blocks`、`step_sessions`、`app_settings`）与 5 条查询索引。
  - 与 `src/domain/entities.ts` 及 `BrowserStorageAdapter` 保持字段级一致（包含用于承载「眼前一件事」初始目标背景摘要的 `tasks.background_summary TEXT NOT NULL DEFAULT ''`）。
  - 所有子表外键均配置 `ON DELETE CASCADE`；未来接入 SQLite 连接池时，需在连接打开后立即执行 `PRAGMA foreign_keys = ON;`。

## 3. Tauri 2 插件与 TypeScript 适配器映射
| 能力域 | Tauri 2 官方插件 | TypeScript 适配层映射 | 运行时探测 |
|---|---|---|---|
| 本地 SQLite 持久化 | `tauri-plugin-sql` | `src/adapters/storage/SqliteStorageAdapter.ts` | `src/adapters/runtime.ts`（`isTauriRuntime`） |
| 跨 CORS HTTPS 直连 DeepSeek | `tauri-plugin-http` | `src/adapters/http/TauriHttpAdapter.ts` | `src/adapters/runtime.ts`（`isTauriRuntime`） |

## 4. 后续启用桌面原生构建前置条件
当需要联调与打包 Windows 原生桌面端时，按以下前置条件准备环境并初始化 `Cargo.toml`：
1. 安装 `rustup`（提供 `rustc` 与 `cargo`，使用 MSVC 工具链）；
2. 安装 Microsoft Visual Studio C++ Build Tools（勾选“使用 C++ 的桌面开发”基础组件）；
3. 确认 Windows 10/11 WebView2 运行时可用。

## 5. 合规与范围边界
- `app_settings` 仅用于保存本机非敏感偏好、联网披露确认状态及用户自配的 DeepSeek API Key，与业务实体分离存储。
- 请勿在文档、界面或配置中对本地配置文件作出超出普通本地存储的安全承诺。
- 远期 v0.3 的 Windows 前台进程观察能力属于未来扩展规划，不在 v0.1 范围内。
