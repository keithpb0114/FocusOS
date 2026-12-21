# 理清思绪

## Purpose

让用户独立梳理想法，自愿把聊天中的方向转成计划。

核对入口：`src/workflows/thoughtChat.ts`、`src/orchestrator/thoughtThreads.test.ts`、`src/workflows/widgets.test.ts`。

## Requirements

### Requirement: 会话隔离

系统 SHALL 支持独立的新建、切换及删除会话，限制保存与外发的消息范围。

#### Scenario: 长对话

- **WHEN** 单个会话超过 40 条消息
- **THEN** 本地仅保留最近 40 条，聊天请求最多采用最近 20 条，不附本地消息 ID 或时间戳。

#### Scenario: 切换线程

- **WHEN** 用户在回复到达前换到另一会话
- **THEN** 旧回复及其画像提示不得挂到新会话，临时资料不得串用。

### Requirement: 声明式互动

系统 SHALL 校验积木类型、数量、选项、范围及嵌套文案，只渲染当前场景允许的交互。

#### Scenario: 思绪可视化

- **WHEN** 回复带思绪关系图或阻力温度卡
- **THEN** 这类专属积木仅限聊天，每轮至多一个，非法结构不得作为有效帧展示。

### Requirement: 自愿交接

系统 SHALL 允许用户接受交接提议，携带摘要、相关前情和已授权材料转入单任务或长期规划。

#### Scenario: 规划占用

- **WHEN** 已有未确认草案或护航流程锁定
- **THEN** 拒绝覆盖并提示，原会话不得标为已交接。

#### Scenario: 取消交接

- **WHEN** 新规划取消或启动失败
- **THEN** 释放借用的临时引用，原会话仍可使用自己的材料，不创建计划。
