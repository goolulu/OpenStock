# Proposal

## Why

OpenStock 的自选股和价格提醒目前只能通过网页登录后操作，外部 AI 客户端无法以用户身份调用。新增 MCP 服务端，让用户通过个人 API Token 授权 AI 读取、创建自己的自选股和固定价格提醒。

## What Changes

- 新增 `/api/mcp` Streamable HTTP 入口，使用官方 TypeScript SDK 处理 MCP 协议；仅提供 HTTP 传输。
- 提供七个工具：`get_watchlist`、`add_to_watchlist`、`list_watchlist_groups`、`create_watchlist_group`、`add_to_watchlist_group`、`list_price_alerts`、`create_price_alert`。
- 个人设置增加 Token 创建、元数据列表和撤销功能。Token 绑定用户、具有有效期和细分权限，明文仅在创建成功时展示一次，数据库仅保存摘要。
- 每次 MCP 请求使用 `Authorization: Bearer <token>` 校验有效期、撤销状态和用户存在性；工具访问只操作该用户的数据。
- 从现有 Server Actions 抽取受信任用户上下文下的共享业务服务，保留网页登录鉴权、缓存刷新、数量限制、股票代码校验和提醒功能开关。
- 价格提醒创建要求幂等键，防止重试或并发重放生成重复提醒；结果和错误采用稳定、可机器读取的结构。
- 增加 Token 生命周期、权限、用户隔离、真实 MCP HTTP 交互、幂等及原有网页功能回归验证，补充接入说明。
- 首版不包含行情／搜索／新闻工具、stdio、独立旧版 SSE 入口、OAuth 授权流程、通过 MCP 修改／删除数据或创建均线提醒。

## Capabilities

### New Capabilities

- `mcp-access`: Streamable HTTP 服务入口、工具发现与执行、请求鉴权、权限检查、限流及错误契约。
- `mcp-api-tokens`: 用户个人 Token 的安全签发、元数据展示、有效期、细分权限及即时撤销。
- `mcp-watchlist-alerts`: 自选股及分组的读取、创建／添加，以及固定价格提醒的读取、幂等创建和用户隔离。

### Modified Capabilities

无。`openspec/specs/` 当前没有已登记规格；本变更新增上述能力，不改写已有 FMP 迁移变更。

## Impact

- 新增 `lib/mcp/`、`app/api/mcp/route.ts`、Token 模型和管理 Actions、个人设置 Token 面板及翻译文案。
- 调整 `lib/actions/watchlist.actions.ts`、`lib/actions/watchlist-lists.actions.ts`、`lib/actions/alert.actions.ts`，抽取共用服务；按需为提醒模型增加可选幂等字段及局部唯一索引，兼容已有记录。
- 新增官方 MCP TypeScript SDK 及其所需 schema 校验依赖并更新锁文件；执行阶段固定兼容 Next.js 15 Web Request/Response 的稳定版本与支持的协议版本。
- MongoDB 增加 Token 集合和必要索引；不要求新数据库服务或副本集，不新增全局共享 MCP Token。
- 文档覆盖个人 Token 配置、权限、到期／撤销、重试规则和提醒依赖的现有 Inngest／邮件配置；首版只承诺支持可配置自定义 Authorization Header 的 MCP 客户端。
