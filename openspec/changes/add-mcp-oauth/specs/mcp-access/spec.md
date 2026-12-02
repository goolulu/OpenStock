# Spec Delta

## MODIFIED Requirements

### Requirement: Bearer authentication on every request
系统 MUST 从每次 MCP 协议请求的 `Authorization: Bearer <token>` 获取身份，并验证凭证、到期时间、撤销状态和所属用户存在性。个人 API Token 与启用后签发给当前 MCP 资源的 OAuth 访问令牌均可作为 Bearer 凭证。系统 MUST NOT 从 URL、工具参数、MCP 会话标识或网页登录 Cookie 推导 MCP 身份，认证存储故障 MUST 拒绝访问。

#### Scenario: Missing or invalid token
- **WHEN** 请求缺少 Token，或 Token 无效、过期、已撤销、所属用户已删除
- **THEN** 服务端返回 HTTP 401，且不执行任何业务工具

#### Scenario: Cookie cannot replace a token
- **WHEN** 请求仅携带有效网页登录 Cookie，或在 URL 中提供 Token
- **THEN** 服务端返回 HTTP 401

#### Scenario: Authentication storage unavailable
- **WHEN** Token 或用户校验所需存储不可访问
- **THEN** 服务端返回 HTTP 503，且不执行业务工具

#### Scenario: OAuth and personal access
- **WHEN** 客户端分别携带当前资源的有效 OAuth 访问令牌和已有有效个人 API Token 初始化并调用 MCP
- **THEN** 每个请求按其凭证所属账号和权限执行，个人 API Token 无需重新签发

#### Scenario: Credential issued for another purpose
- **WHEN** 请求携带 OAuth 刷新令牌、其他客户端或其他资源的访问令牌，或在 OAuth 关闭时提交 OAuth 访问令牌
- **THEN** 服务端返回 HTTP 401，且不执行任何业务工具

### Requirement: Tool permissions
系统 SHALL 独立授予每个工具要求的权限，包括 `watchlist:read`、`watchlist:create`、`alerts:read`、`alerts:create`。工具发现 MUST 仅展示凭证有权使用的工具，且服务端 MUST 在执行前验证对应权限。OAuth 的协议用途权限不得转换成 OpenStock 工具权限。

#### Scenario: Read-only watchlist access
- **WHEN** 仅具有 `watchlist:read` 的 Token 请求工具列表
- **THEN** 列表仅包含 `get_watchlist` 和 `list_watchlist_groups`
- **AND** 直接调用 `add_to_watchlist`、`create_watchlist_group` 或 `add_to_watchlist_group` 不产生写入并返回权限错误

#### Scenario: Alert permissions are independent
- **WHEN** 仅具有 `alerts:create` 的 Token 调用 `create_price_alert`
- **THEN** 服务端允许执行合法创建操作
- **AND** 该 Token 无权读取提醒或操作自选股

#### Scenario: OAuth scope required for an undisclosed tool
- **WHEN** 有效 OAuth 访问令牌尝试调用未授权工具
- **THEN** 服务端拒绝执行并返回 HTTP 403 和包含 `insufficient_scope`、所需权限及资源元数据 URL 的 Bearer 挑战
- **AND** 使用个人 API Token 的权限错误继续以原 MCP 工具错误契约返回

### Requirement: Bounded requests and user rate limits
系统 SHALL 将 MCP 请求体限制为 64 KiB，并按用户共享限制每分钟最多 120 次已认证 POST 请求。所有创建工具的调用合计 SHALL 限制为每分钟 30 次，同一用户的个人 API Token 与 OAuth 访问令牌 MUST 共用额度。拒绝超限请求 SHALL 返回 HTTP 429 和 `Retry-After`，存储故障 MUST NOT 绕过额度检查。

#### Scenario: Multiple tokens share a budget
- **WHEN** 某用户的多个 Token 合计超过请求或创建调用额度
- **THEN** 后续超额请求收到 HTTP 429，且不执行写入

#### Scenario: Request body too large
- **WHEN** 客户端提交超过 64 KiB 的请求体
- **THEN** 服务端返回 HTTP 413，且不解析或执行业务写入

#### Scenario: OAuth and personal tokens share the same quota
- **WHEN** 同一用户交替使用 OAuth 和个人 API Token 调用 MCP
- **THEN** 两种凭证合并消耗该用户的调用额度，其他用户的额度独立计算
