# Spec Delta

## Purpose

允许 OpenStock 用户为外部 AI 客户端签发个人 API Token，在无需分享网页登录 Cookie 或供应商密钥的情况下授予指定能力，并通过有效期、元数据查看与即时撤销管理这些授权的生命周期。

## ADDED Requirements

### Requirement: User-owned token management
系统 SHALL 在个人设置中提供 Token 创建、列表和撤销操作，所有操作 MUST 使用服务端实时验证的网页登录身份。API Token 本身 MUST NOT 授予 Token 管理能力，管理接口 MUST NOT 接受客户端指定的所属用户。

#### Scenario: Create a token for the signed-in user
- **WHEN** 已登录用户提交合法名称、权限和有效期
- **THEN** 系统为当前用户签发 Token 并返回该 Token 的元数据与一次性明文

#### Scenario: Revoked web session cannot issue tokens
- **WHEN** 用户已被撤销的网页登录会话尝试创建或撤销 Token
- **THEN** 系统拒绝操作，即使客户端仍持有尚未过期的会话 Cookie 缓存

#### Scenario: Token cannot manage other tokens
- **WHEN** 客户端仅持有 MCP API Token 请求 Token 管理功能
- **THEN** 系统拒绝访问，且 MCP 工具列表不包含任何 Token 管理工具

### Requirement: Secret generation and one-time disclosure
每个 Token MUST 包含至少 256 位安全随机熵。系统 MUST 仅持久化不可逆摘要和非秘密元数据，完整 Token SHALL 只在创建成功响应及当前页面的一次性展示中出现，后续查询、日志和错误 MUST NOT 包含完整 Token 或摘要。

#### Scenario: Token list does not disclose a secret
- **WHEN** 用户创建 Token 后刷新页面或再次请求 Token 列表
- **THEN** 系统仅展示 ID、名称、掩码前缀、权限、创建时间、到期时间及撤销状态
- **AND** 无法通过列表或详情再次获得明文或摘要

### Requirement: Explicit bounded token configuration
Token 名称 SHALL 为去除首尾空白后 1 至 60 个字符；权限 SHALL 为四种已定义权限中非空且去重的子集。用户 SHALL 可选择 30、90 或 365 天有效期，默认 90 天；新建表单 SHALL 默认仅选中两种读取权限，写入权限必须明确选择。

#### Scenario: Explicit write permission
- **WHEN** 用户保留默认权限创建 Token
- **THEN** Token 仅具有 `watchlist:read` 和 `alerts:read`
- **AND** 用户明确选中写入权限后签发的 Token 才能执行对应创建操作

#### Scenario: Reject invalid token configuration
- **WHEN** 用户提交空名称、过长名称、空权限、未知权限或非支持的有效期
- **THEN** 系统返回校验错误且不签发 Token

### Requirement: Immediate expiry and revocation enforcement
系统 MUST 在每个 MCP 请求中检查 Token 到期和撤销状态，不得以认证缓存延长有效性。撤销 SHALL 幂等且只影响当前用户所属 Token；撤销成功后开始的请求 MUST 拒绝该 Token，已开始执行的请求不保证中断。

#### Scenario: Revoke then reuse
- **WHEN** 用户撤销自己的 Token 后客户端再次使用它访问 MCP
- **THEN** 服务端返回 HTTP 401，且不读取或创建业务数据

#### Scenario: Expired token remains unusable before cleanup
- **WHEN** Token 已到期但其数据库记录尚未清理
- **THEN** 系统仍拒绝该 Token 的所有 MCP 请求

#### Scenario: Another user's token identifier
- **WHEN** 用户提交不属于自己的 Token ID 撤销请求
- **THEN** 系统不修改该 Token，且响应不泄露其所属用户或元数据

### Requirement: Safe token management interface
个人设置 SHALL 提供名称、权限、有效期输入，展示一次性 Token 并支持复制，提醒用户妥善保存；列表 SHALL 支持撤销自己的 Token。敏感响应 MUST 禁止缓存，页面文案 SHALL 覆盖项目现有语言。

#### Scenario: Copy a newly issued token
- **WHEN** 用户成功创建 Token
- **THEN** 页面显示可复制的完整 Token、到期时间及仅展示一次的提示
- **AND** 离开或刷新后仅能看到元数据

#### Scenario: Revoke from personal settings
- **WHEN** 用户在列表中撤销自己的 Token
- **THEN** 页面更新为已撤销状态且不再将其显示为有效授权
