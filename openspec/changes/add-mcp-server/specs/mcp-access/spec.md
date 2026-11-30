# Spec Delta

## Purpose

为可配置 Authorization Header 的外部 AI 客户端提供 OpenStock MCP 接入契约，统一工具发现、用户认证、权限、限流与错误处理，使各客户端只能访问已授权用户的自选股和价格提醒。

## ADDED Requirements

### Requirement: Streamable HTTP endpoint
系统 SHALL 在 `/api/mcp` 提供 MCP Streamable HTTP 服务，使用公开说明的协议版本处理工具发现和调用，无需客户端携带网页登录 Cookie。首版 SHALL NOT 提供 stdio、独立旧版 SSE 入口或行情工具。

#### Scenario: Discover tools over HTTP
- **WHEN** 支持服务端公开协议版本的客户端携带有效 Token 按协议连接并请求工具列表
- **THEN** 服务端返回该 Token 权限允许的工具及参数 schema
- **AND** 可用工具全集仅为 `get_watchlist`、`add_to_watchlist`、`list_watchlist_groups`、`create_watchlist_group`、`add_to_watchlist_group`、`list_price_alerts`、`create_price_alert`

#### Scenario: Unsupported protocol or HTTP method
- **WHEN** 客户端使用不支持的协议版本或 HTTP 方法访问入口
- **THEN** 服务端按公开的 MCP 传输契约返回错误或 HTTP 405，且不执行工具写入

### Requirement: Bearer authentication on every request
系统 MUST 从每次 MCP 协议请求的 `Authorization: Bearer <token>` 获取身份，并验证 Token、到期时间、撤销状态和所属用户存在性。系统 MUST NOT 从 URL、工具参数、MCP 会话标识或网页登录 Cookie 推导 MCP 身份，数据库故障 MUST 拒绝访问。

#### Scenario: Missing or invalid token
- **WHEN** 请求缺少 Token，或 Token 无效、过期、已撤销、所属用户已删除
- **THEN** 服务端返回 HTTP 401，且不执行任何业务工具

#### Scenario: Cookie cannot replace a token
- **WHEN** 请求仅携带有效网页登录 Cookie，或在 URL 中提供 Token
- **THEN** 服务端返回 HTTP 401

#### Scenario: Authentication storage unavailable
- **WHEN** Token 或用户校验所需存储不可访问
- **THEN** 服务端返回 HTTP 503，且不执行业务工具

### Requirement: Tool permissions
系统 SHALL 支持 `watchlist:read`、`watchlist:create`、`alerts:read`、`alerts:create` 四种权限；所有工具 MUST 在执行前验证对应权限。用户仅能读取或创建自选数据的权限 MUST 独立授予。

#### Scenario: Read-only watchlist access
- **WHEN** 仅具有 `watchlist:read` 的 Token 请求工具列表
- **THEN** 列表仅包含 `get_watchlist` 和 `list_watchlist_groups`
- **AND** 直接调用 `add_to_watchlist`、`create_watchlist_group` 或 `add_to_watchlist_group` 不产生写入并返回权限错误

#### Scenario: Alert permissions are independent
- **WHEN** 仅具有 `alerts:create` 的 Token 调用 `create_price_alert`
- **THEN** 服务端允许执行合法创建操作
- **AND** 该 Token 无权读取提醒或操作自选股

### Requirement: Bounded requests and user rate limits
系统 SHALL 将 MCP 请求体限制为 64 KiB，并按用户共享限制每分钟最多 120 次已认证 POST 请求。所有创建工具的调用合计 SHALL 限制为每分钟 30 次，同一用户的多个 Token MUST 共用额度；拒绝超限请求 SHALL 返回 HTTP 429 和 `Retry-After`，存储故障 MUST NOT 绕过额度检查。

#### Scenario: Multiple tokens share a budget
- **WHEN** 某用户的多个 Token 合计超过请求或创建调用额度
- **THEN** 后续超额请求收到 HTTP 429，且不执行写入

#### Scenario: Request body too large
- **WHEN** 客户端提交超过 64 KiB 的请求体
- **THEN** 服务端返回 HTTP 413，且不解析或执行业务写入

### Requirement: Origin validation and private responses
系统 MUST 拒绝不在同源或显式允许列表中的浏览器 Origin；允许不带 Origin 的已认证原生客户端。响应 SHALL 标记为 `Cache-Control: no-store`，且 MUST NOT 向跨域请求反射任意 Origin 或允许通过 Cookie 调用 MCP。

#### Scenario: Untrusted browser origin
- **WHEN** 请求携带未被允许的 Origin
- **THEN** 服务端返回 HTTP 403，且不执行工具

### Requirement: Stable tool results and errors
工具结果 SHALL 提供结构化数据及兼容客户端的文本 JSON 表示。参数错误、权限不足、记录不存在、额度用尽、功能禁用、幂等冲突和内部失败 SHALL 具有稳定错误代码；业务失败 MUST NOT 伪装为空列表或成功，错误 MUST NOT 泄露凭据、数据库细节或他人记录。

#### Scenario: Database read fails
- **WHEN** 已认证工具查询用户数据时数据库失败
- **THEN** 工具返回 `isError: true` 和 `INTERNAL_ERROR`，而非空列表

#### Scenario: Invalid tool arguments
- **WHEN** 调用包含错误类型、未知字段或不合法的业务参数
- **THEN** 服务端拒绝调用且不写入，客户端能识别参数错误
