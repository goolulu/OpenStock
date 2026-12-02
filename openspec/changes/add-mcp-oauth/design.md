# Design

## Context

`app/api/mcp/route.ts` 在解析 MCP 请求前调用 `authenticateMcp`，将 `McpIdentity` 交给工具注册和用户限流。当前实现只验证 `ost_mcp_` 开头的个人 Token。`lib/better-auth/auth.ts` 已在同一 MongoDB 中维护网站账户和会话，网站敏感操作通过 `requireUserId()` 依据数据库中的会话鉴权。邮箱登录页和社交登录按钮目前在完成登录后进入 Dashboard，需要为 OAuth 授权补齐续接。

现有京东云实例对外使用 HTTP。`BETTER_AUTH_URL` 已是部署中的公开地址配置，OAuth 启用时要求它是代理对外服务的 HTTPS origin。`add-mcp-server` 仍是未归档的基础规格，其首版工具目录早于现有图表与分析工具。OAuth 权限映射以当前 `MCP_SCOPES` 和 `TOOL_SCOPES` 为准。

## Goals / Non-Goals

**Goals**

- 用 OpenStock 现有账号完成 ChatGPT 授权，并为同一账号的两种 MCP 凭证复用现有调用上下文。
- 在 MongoDB 中保存客户端、同意和凭证状态，使多实例调用、刷新和撤销使用同一份数据。
- 支持现有自托管部署逐步启用 OAuth，并能单独关闭 OAuth。

**Non-Goals**

- 动态客户端注册、CIMD、其他客户端或第三方身份提供方的兼容性承诺。
- ChatGPT 插件公开上架、域名与证书采购、扩大 MCP 工具目录。

## Decisions

### 在现有 Better Auth 实例中启用 OAuth Provider

使用 `@better-auth/oauth-provider` 与 `better-auth` 同一兼容版本。已检查 npm 中的 `1.7.29` 包，支持资源绑定、S256 PKCE、令牌检查、RFC 7009 撤销及 `iss` 授权响应。实施时同步锁定经过验证的 1.7.x 补丁版本，并保留现有 MongoDB adapter、登录配置和延迟初始化。把授权服务放在同一应用内可直接使用已有账户，避免由独立身份服务引入账号关联和额外部署。采用库的授权码和刷新流程，减少自行实现协议状态与并发语义的范围。 [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)

OAuth 只在 `MCP_OAUTH_ENABLED=true` 时尝试启用。公开 origin 使用 `BETTER_AUTH_URL`，授权服务器标识为 `<origin>/api/auth`，资源标识为 `<origin>/api/mcp`。以 `/.well-known/oauth-protected-resource/api/mcp` 提供 RFC 9728 文档，以 `/.well-known/oauth-authorization-server/api/auth` 提供 RFC 8414 文档，由同一份配置构造挑战和元数据。授权、换令牌和撤销使用 Better Auth 的 `/api/auth/oauth2/` 路由。授权和兑换校验设定的单一资源，刷新沿用原资源。用值正确的 `iss` 响应支持 ChatGPT 的固定回调，并用实际表单显示的完整回调复核登记值。 [MCP 授权规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) · [ChatGPT 回调要求](https://developers.openai.com/plugins/build/auth#redirect-url)

### 显式预注册一个客户端

部署配置提供 `MCP_OAUTH_CLIENT_ID`、`MCP_OAUTH_CLIENT_SECRET`、`MCP_OAUTH_REDIRECT_URI` 和 `MCP_OAUTH_SCOPES`。默认工具权限为 `watchlist:read`、`alerts:read`。授权端点的已登记范围、资源元数据和初始挑战使用同一份权限配置。`offline_access` 仅用于获得刷新令牌，不映射到工具。启用更多权限时须更新注册范围，并由用户重新同意。

注册采用 Better Auth 的服务端 `adminCreateOAuthClient`，使用部署配置指定的客户端 ID 和高熵密钥，登记精确 HTTPS 回调、唯一资源、`authorization_code`、`refresh_token`、S256 PKCE、`client_secret_post` 和用户同意。只在显式配置 `MCP_OAUTH_SETUP_USER_ID` 时，通过 Profile 中的设置操作提供一次性注册入口。服务端在每次调用时用 `requireUserId()` 对照该账号，拒绝客户端提交自定义登记字段。为客户端 ID 和客户端资源关系建立唯一约束，再执行注册。可以重试同一登记或恢复未完成的资源绑定，已经存在且属性不同的登记须由部署者按更新流程处理。注册完成后移除设置账号配置，由应用读取现有登记。相较自动注册，预注册可固定允许的回调和权限，并避免运行时依赖服务端出站读取 ChatGPT 客户端元数据。 [Better Auth 客户端注册](https://better-auth.com/docs/plugins/oauth-provider/clients) · [预注册客户端支持](https://developers.openai.com/api/docs/guides/custom-mcp-server#how-to-use)

### 用网页会话完成登录与同意

按 Better Auth 的签名授权请求续接邮箱和已启用的社交登录。在授权专用页面展示客户端名、登录账号、逐项权限及是否允许后台刷新。由服务端对有效会话和签名授权请求校验后执行批准或拒绝。当前应用有五分钟会话 Cookie 缓存，签发授权码的路径须使用数据库中的会话状态。未携带可验证 OAuth 续接参数的普通登录继续进入 Dashboard。采用库的登录与同意续接可由库约束回调目标，并避免接受客户端传来的任意返回地址。 [Better Auth 登录与同意流程](https://better-auth.com/docs/plugins/oauth-provider#login-and-consent-pages)

### 使用不透明访问令牌和本地令牌检查

配置 OAuth Provider 的不透明模式，在 MongoDB 保存访问与刷新令牌摘要，访问令牌默认有效一小时，刷新令牌默认有效 30 天。设置独立的令牌前缀及零重用宽限。授权码最长有效十分钟。OAuth 分支在服务端用配置的已登记客户端凭证调用 `auth.api.oauth2Introspect`，固定 `token_type_hint=access_token` 并校验 `active`、`iss`、准确的 `aud`、客户端标识、到期和用户存在性。用进程内调用以免应用通过公网请求自身。与离线 JWT 验证相比，每次检查持久化状态可以使撤销立即生效，代价是增加数据库检查。

在 `/api/mcp` 解析 Bearer 头后，按凭证类型调用对应验证器，验证失败在该分支结束。访问令牌的 `sub` 使用 OpenStock 用户 ID。工具权限来自凭证授予范围与本地启用范围的交集。映射后复用 `McpIdentity` 和现有 `TOOL_SCOPES`、`consumeMcpBudget`。OAuth 范围不足返回 RFC 6750 挑战，个人 Token 使用现有工具错误格式。沿用 64 KiB MCP 请求限制、Origin 检查和 JSON 传输。日志记录认证阶段、凭证类型、可安全记录的客户端或内部用户标识、结果及可重试性，省略请求体、认证头和 OAuth 敏感参数。 [Better Auth 令牌与资源](https://better-auth.com/docs/plugins/oauth-provider/tokens)

## Risks / Trade-offs

- 公开地址不一致会导致发现、回调或 `aud` 校验失败。通过部署配置统一构造公开 URL，在反向代理后的真实 HTTPS 路径验证。代理不缓存授权响应，访问日志和应用日志均剔除授权 URL 的敏感查询字段。
- 当前 MongoDB 部署可为单节点。通过现有 `MongoMemoryServer` 集成方式和真实 HTTP 并发测试验证授权码消费、刷新轮换和注册的原子性。数据库能力不足时禁止启用，不能以放宽验证代替协议要求。
- OAuth 认证存储故障可能影响已安装插件的调用。对无效凭证返回 `401`，对配置或存储故障返回可诊断的不可用响应。通过日志定位失败阶段，避免把配置错误误报成用户令牌已过期。
- 已有注册所用的作用域、回调或密钥改动会影响现有 ChatGPT 连接。利用明确的更新和重新授权流程验证调整，避免在应用启动时自动覆盖已登记客户端。

## Migration Plan

1. 安装包含 OAuth 能力的版本，先保持 OAuth 开关关闭，回归个人 API Token、网页邮箱和已启用社交登录。
2. 为实例准备对外 HTTPS origin，检查 TLS、反向代理与 `BETTER_AUTH_URL` 一致。按现有部署流程通过 GitHub Actions Variables 和 Secrets 提供 OAuth 参数，受限设置账号完成一次预注册。
3. 在 ChatGPT 选择「服务器 URL」和「OAuth」，输入 `https://<域名>/api/mcp`、预注册客户端 ID 和密钥。用测试账号完成允许和拒绝，确认工具清单以及 `get_watchlist` 只读取该账号的数据。
4. 回滚时关闭 OAuth 开关并验证 OAuth 凭证不再进入 MCP，同时用个人 Token 做回归。保留授权记录供诊断或由部署者执行明确的撤销流程。
