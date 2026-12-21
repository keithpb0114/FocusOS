# 联网、凭据与数据管理

## Purpose

在桌面和浏览器预览中保持一致的授权、业务事务与数据迁移边界。

核对入口：`src/adapters/secretStore.ts`、`src/orchestrator/dataPortability.ts`、`src/orchestrator/memoryPrivacy.test.ts`、`src/workflows/harness/agentHarness.test.ts`。

## Requirements

### Requirement: 外发前实时授权

系统 SHALL 允许保留 Key 随时关闭 AI 联网，关闭不影响本地计时。

#### Scenario: 保存凭据与关闭联网

- **WHEN** 成功保存非空 Key
- **THEN** 启用 AI 联网。用户可在标题栏关闭联网以停止新增外发，也可仅关闭每周自动整理而继续主动调用 AI。

#### Scenario: 撤回授权

- **WHEN** 用户在探索、工具等待、收敛、纠偏或整理期间关闭联网
- **THEN** 每次新增外发前实时核对取消、同意和凭据，未同意或撤回后新增请求为零。迟到整理结果不得生成提案。

### Requirement: 凭据隔离

系统 SHALL 如实展示凭据存储后端，递归检查请求、记忆、聊天与备份中的敏感内容。

#### Scenario: 浏览器或明文后端

- **WHEN** 用户查看凭据状态
- **THEN** 明确说明未加密，不得声称加密存储。旧凭据迁移成功后才清除旧值。

#### Scenario: 发现嵌套凭据

- **WHEN** 内容含嵌套编码的密钥或私钥
- **THEN** 阻止敏感内容外发或写入记忆，合法图片豁免仅限本轮已授权的实际图片载荷。

### Requirement: 安全备份与导入

系统 SHALL 在 SQLite 与浏览器存储间兼容业务备份，校验结构、关联与敏感数据后再替换。

#### Scenario: 导出

- **WHEN** 用户备份含资料、聊天和计时的工作区
- **THEN** 保留有效计时历史，排除 API Key、调试日志、待审整理提案、本机绝对路径与图片二进制。

#### Scenario: 导入成功

- **WHEN** 用户恢复有效备份
- **THEN** 重置联网同意、清除 Key 和本机材料授权，需重新配置和确认。旧数据缺失的可选字段按兼容规则补齐。

#### Scenario: 导入失败

- **WHEN** 输入有非法关联或敏感凭据
- **THEN** 拒绝发布无效数据，不以半份备份覆盖现有工作区。

### Requirement: 清空业务

系统 SHALL 区分业务数据、设置与诊断记录。

#### Scenario: 用户确认清空

- **WHEN** 执行清空业务数据操作
- **THEN** 移除业务内容，保留设置与最近至多 50 条诊断日志，不自动重启新手引导。
