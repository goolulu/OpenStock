# Spec Delta

## Purpose

让 ChatGPT 通过标准 OAuth 流程访问已登录用户授权的 OpenStock MCP 工具。用户在 OpenStock 确认权限，客户端只能使用签发给当前 MCP 资源的访问令牌执行授权范围内的操作。

## ADDED Requirements

### Requirement: OAuth discovery for the canonical MCP resource
启用 OAuth 时，系统 SHALL 以配置的公网 HTTPS 地址加 `/api/mcp` 作为资源标识，公开 RFC 9728 资源元数据和 RFC 8414 授权服务器元数据。MCP 的未认证响应 MUST 返回 HTTP 401 和包含 `resource_metadata` 的 Bearer 挑战。

#### Scenario: Discover OAuth from the MCP endpoint
- **WHEN** ChatGPT 向启用 OAuth 的 `/api/mcp` 发起未认证的初始化请求
- **THEN** 客户端可按挑战返回的 URL 获取资源标识、授权服务器和默认权限
- **AND** 授权服务器元数据公开一致的 `issuer`、授权与令牌端点、预注册客户端使用的认证方式和 `S256` PKCE

#### Scenario: Canonical metadata behind a reverse proxy
- **WHEN** 请求经反向代理转发，且传入的 Host 或转发头与配置的公开地址不同
- **THEN** 资源标识、授权服务器标识和发现 URL 均取自部署配置

#### Scenario: OAuth unavailable on the original HTTP deployment
- **WHEN** OAuth 关闭，或启用时缺少有效 HTTPS 地址或客户端配置
- **THEN** OAuth 发现和授权路径拒绝使用并提供可诊断的状态，原有个人 API Token 客户端可继续连接

### Requirement: Registered ChatGPT client and authorization code security
系统 SHALL 为显式注册的 ChatGPT 客户端提供 OAuth 授权码流程。授权码 MUST 短时、单次使用，并绑定客户端、完整回调地址、S256 PKCE 和当前 MCP 资源。令牌端点 MUST 验证注册的客户端凭证。

#### Scenario: Complete the standard OAuth exchange
- **WHEN** 预注册客户端提交合法授权请求，用户批准，且客户端提交匹配的授权码、回调、PKCE verifier 和资源
- **THEN** 令牌端点返回针对该 MCP 资源的访问令牌和获准的刷新令牌
- **AND** 授权响应回传客户端的 `state` 及授权服务器标识 `iss`

#### Scenario: Reject an unregistered or altered request
- **WHEN** 请求使用未登记客户端、不同回调、不同资源、错误客户端凭证、缺少 `S256` 或不匹配的 verifier
- **THEN** 相关端点拒绝该请求且不签发令牌
- **AND** 系统不得向未登记的回调地址重定向

#### Scenario: Authorization code replay
- **WHEN** 同一个授权码被重复或并发兑换
- **THEN** 最多一次兑换成功，其余请求返回 OAuth 错误

### Requirement: User consent binds the OpenStock account and scopes
系统 SHALL 通过当前有效的 OpenStock 网页会话识别授权用户。首次授权或扩大权限时，用户 MUST 看见客户端名称、当前账号和申请的工具权限，并明确同意或拒绝。系统 MUST 将授权与账号、客户端、MCP 资源及同意的权限绑定。

#### Scenario: Resume after signing in
- **WHEN** 未登录用户通过 OpenStock 完成现有邮箱密码登录或已启用的社交登录
- **THEN** 浏览器继续该次已验证的 OAuth 请求，并以实际登录账号展示授权页
- **AND** 修改授权续接参数或使用已撤销的网页会话不能批准请求

#### Scenario: Deny access
- **WHEN** 当前用户选择拒绝
- **THEN** 客户端收到 OAuth `access_denied`，且系统不签发授权码或令牌

#### Scenario: Request read and write permissions
- **WHEN** 客户端按部署配置申请 MCP 权限
- **THEN** 默认范围只包含自选股和价格提醒读取权限
- **AND** 写权限须在注册客户端的许可范围内，且扩大权限须再次获得用户明确同意
- **AND** 超出许可范围或未知的 MCP 权限返回 OAuth `invalid_scope`

### Requirement: Short-lived access and refresh token lifecycle
系统 SHALL 仅在用户授权的资源和权限内签发、刷新 OAuth 凭证。访问令牌 MUST 有明确的有效期。授权客户端可撤销自身令牌，刷新令牌 MUST 在使用时轮换，并拒绝重复使用已轮换的值。

#### Scenario: Refresh a signed-in user's grant
- **WHEN** 原客户端提交有效的刷新令牌并请求原资源和等同或更小的权限
- **THEN** 令牌端点签发新的访问令牌和刷新令牌，旧刷新令牌失效
- **AND** 请求另一资源或扩大权限时返回 OAuth 错误

#### Scenario: Revoke a refresh token family
- **WHEN** 客户端成功撤销其刷新令牌，或服务端检测到旧刷新令牌被重用
- **THEN** 已撤销的刷新凭证不能再换取令牌，与撤销关联的访问令牌不能再执行 MCP 请求

#### Scenario: Token response privacy
- **WHEN** 系统处理 OAuth 登录、同意、换令牌或撤销请求
- **THEN** 敏感响应不可缓存，日志和错误中不包含密码、会话、授权码、客户端密钥或令牌原文
