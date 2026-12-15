# FocusOS Windows 代码签名 · M0

M4 仅面向 10–20 名受邀测试者，可使用未签名包；公开发布前必须完成 Authenticode 签名。签名验证来源与完整性，不保证 SmartScreen 不提示。

## 方案与门槛

- **OV / EV**：向受信任 CA 申请，均需主体核验、付费及合规硬件密钥保护（令牌或托管 HSM）。EV 审核更严格，不应仅为消除 SmartScreen 提示而购买。先评估 OV、交付周期及 CI 能否访问签名设备。
- **Azure Trusted Signing（现名 Artifact Signing）**：优先核对[地区及组织/个人资格](https://learn.microsoft.com/azure/artifact-signing/overview)，需要 Azure 订阅、身份验证、公共信任证书配置和签名角色授权，按套餐计费。适合托管密钥与 CI；私有信任配置不适合公开分发。

## M4 邀请消息模板

> 这是 FocusOS [版本] 未签名内测包，仅从 [官方链接] 下载 [文件名]。在 PowerShell 执行 `Get-FileHash -Algorithm SHA256 ".\[文件名]"`，与通过独立可信渠道收到的 [SHA256] 核对。若一致且确认来源，遇到 Windows「已保护你的电脑」时可选择「更多信息 → 仍要运行」。如哈希不符、出现恶意软件告警、组织策略阻止或没有此选项，请停止并联系 [联系人]。无需关闭系统防护。

## 公开发布检查

- [ ] 核准发布者名称、证书有效期、续期负责人和 CI 最小权限；密钥不进入仓库或构建日志。
- [ ] 配置 Tauri Windows 签名（证书指纹或自定义签名命令），SHA-256 摘要 + RFC 3161 SHA-256 时间戳，先签程序再签 NSIS / MSI。
- [ ] 对最终安装包与安装后的 EXE 分别执行 `signtool verify /pa /all /v <文件>`，确认签名链、发布者、时间戳；签后计算并发布 SHA-256。
- [ ] 在干净的 Windows 10 / 11 从发布链接下载、安装、启动、卸载，记录 SmartScreen 与 UAC 展示结果。
