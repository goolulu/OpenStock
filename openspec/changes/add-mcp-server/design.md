# Design

## Context

动机和用户确认范围见 [proposal.md](proposal.md)。本变更跨越 HTTP 协议、用户身份、数据库和个人设置，需要独立设计。

- 项目使用 Next.js 15 App Router、TypeScript、Better Auth、Mongoose 和 Vitest；运行环境包括 Node/Docker、Vercel 及 vinext/Workers。
- `lib/actions/watchlist.actions.ts`、`watchlist-lists.actions.ts` 和 `alert.actions.ts` 通过网页会话获取用户，不能直接充当 API Token 认证工具。读取失败目前会返回空数组，MCP 需要显式错误。
- 默认收藏与命名分组分别存储，规则为默认 50 只、最多 10 组、每组 50 只，存在唯一索引。分组插入已有原子更新和并发数量回退处理。
- 固定价格和 SMA 提醒共用提醒集合；创建受 `alertsEnabled` 限制，当前仅在 `NEXT_PUBLIC_OPENSTOCK_DATA_MODE=realtime` 时启用，激活提醒最多 50 个，默认 90 天过期。
- 网页写入通过 `requireUserId()` 禁用会话 Cookie 缓存校验身份。MCP 不能继承仅检查 Cookie 存在性的中间件逻辑；现有 middleware matcher 不匹配 `/api/mcp`。
- `database/request-connection.ts` 的 `modelOn()` 支持请求级 Workers 连接；新模型遵循该模式，避免缓存已关闭连接。
- 主规格尚为空，新增三个能力的 delta；已有 FMP 迁移保持原状。

## Goals / Non-Goals

**Goals:**

- 将认证入口和业务逻辑分开，用服务器构造的用户上下文调用共享服务。
- 在无独立 MCP 进程、无数据库副本集要求的情况下提供请求级 HTTP 工具。
- 让创建结果可重试，提供明确错误，并保持网页数据和提醒调度一致。

**Non-Goals:**

- 不把七个业务工具扩展为任意数据库查询或 Token 管理工具。
- 不改变现有提醒调度、邮件配置、行情套餐或 SMA 创建行为。
- 不引入 MongoDB 多文档事务、全局分布式业务配额改造、通知订阅或持久 SSE 连接。

## Decisions

### 1. Official SDK v2 with request-scoped HTTP handling

使用官方稳定 v2 服务端包 `@modelcontextprotocol/server` 及 schema 校验库，Next Route Handler 使用 Web Request/Response 对应的 Streamable HTTP 适配。锁文件固定执行时选择的稳定补丁版本；开发测试使用匹配版本的官方客户端包。安装验证后，SDK 2.4.0 实际声明的最高协议版本为 `2025-11-25`，首版以该版本验证；其他协议版本仅在兼容路径经过测试后列入文档，不宣称支持未经验证的 `2026-07-28`。

每次请求校验身份后创建 MCP server/transport，绑定本请求的 `userId`、`tokenId` 和 scopes，按 SDK 生命周期清理。以请求响应完成工具调用，不维护全局会话映射；只有受支持旧协议路径需要时才处理初始化消息，不将初始化或会话 ID 当作认证。认证失败时返回 HTTP 401 与 Bearer challenge，而非跳转登录页。GET/DELETE 等未使用方法返回 405；支持请求级 SSE 响应不等于提供独立 `/sse` 入口。

替代方案：手写 JSON-RPC 会重复实现协议协商、工具 schema 和错误语义；共享长生命周期 MCP 实例可能串用户、依赖实例粘性，不适合当前多种部署方式。

参考：[传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)、[官方 SDK](https://github.com/modelcontextprotocol/typescript-sdk)。

### 2. Personal API tokens, distinct from OAuth and web sessions

遵循用户选择，首版采用手动配置的个人 API Token。HTTP 使用 Bearer Header，但不宣称实现 MCP 的完整 OAuth 授权发现流程；不提供 OAuth metadata、客户端注册或浏览器授权端点。接入说明明确要求客户端支持配置 Authorization Header。

Token 格式采用 `ost_mcp_` 加 32 字节 CSPRNG 的 base64url 编码。数据库保存 SHA-256 摘要、非秘密显示前缀、名称、用户 ID、权限、创建时间、到期时间、撤销时间；摘要具有唯一索引。高熵 Token 不采用面向人类口令的慢速哈希。明文只通过创建响应返回，禁止记录、回显到 URL、持久化到浏览器 localStorage 或服务器组件属性。

元数据查询和撤销使用实时网页会话校验，不能使用 MCP Token 调用。Token 列表只读取当前用户，撤销以 `{_id, userId}` 过滤且幂等。创建名称 1–60 字符；有效期 30/90/365 天，默认 90 天；默认勾选两项读取权限，创建权限显式勾选。错误及 UI 文案同步英文、波兰文和阿拉伯文。

每次 MCP 请求按摘要查找 Token，并实时检查到期、撤销和 Better Auth 用户是否仍存在。用户 ID 按现有 MongoDB adapter 的实际存储类型转换，转换失败视为无效身份，不接受任意工具参数。存储失败返回 503，不能将失败当成不存在后继续。新请求立即观察撤销，已进入执行的调用不保证取消。Token 到期校验不依赖 TTL 删除任务。

替代方案：环境变量中的共享 Token 不能隔离用户；网页 Cookie 不适合外部客户端；OAuth 流程超出已选范围。

参考：[MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)。

### 3. Tools and scopes

| Tool | Required scope | Input | Result |
|---|---|---|---|
| `get_watchlist` | `watchlist:read` | 空对象 | `items`：默认收藏记录 |
| `add_to_watchlist` | `watchlist:create` | `symbol`, `company?` | 新建或原有 `item` |
| `list_watchlist_groups` | `watchlist:read` | 空对象 | `groups`：名称、成员数和成员 |
| `create_watchlist_group` | `watchlist:create` | `name` | 新建空 `group` |
| `add_to_watchlist_group` | `watchlist:create` | `groupId`, `symbol`, `company?` | `groupId` 和新建或原有 `item` |
| `list_price_alerts` | `alerts:read` | `limit?`, `cursor?` | `alerts`, `nextCursor` |
| `create_price_alert` | `alerts:create` | `symbol`, `targetPrice`, `condition`, `idempotencyKey` | `alert`, `replayed` |

全部 schema 拒绝未知字段，不接受 `userId`。工具列表只注册本 Token 可用工具，调用阶段仍检查权限。只读工具设置只读提示；创建工具不标记为只读，幂等提示仅按实际语义声明。所有输出使用明确 DTO，排除用户 ID、MongoDB 内部字段和幂等摘要；日期为 ISO 8601。

提醒分页使用 `(createdAt, _id)` 降序游标，默认 50 条、最大 100 条；游标是严格校验的 base64url JSON，不包含身份，查询始终附加当前用户。读取返回原有 PRICE/SMA 记录和状态字段，不计算报价或均线。固定价格创建显式返回 `currency: USD`，说明支持的加密代码也是 USD 参考阈值。

新增提醒的默认 `active`、`triggered`、`expiresAt` 由服务端／schema 决定。提醒功能关闭仍允许读取旧记录，禁止创建新的固定价格提醒；MCP 不创建 SMA 提醒。

### 4. Shared services with trusted user context

在 `lib/services/` 抽取自选及提醒共用数据操作和校验；仅服务端内部调用的函数接受受信任 `userId`。网页 Server Actions 保持其认证入口、已有响应形状、翻译、错误处理和 `revalidatePath`；MCP 使用 Token 身份和机器错误包装，成功写入后执行对应页面／布局刷新。

共享服务抛出类型明确的领域错误。MCP 返回 `INVALID_ARGUMENT`、`FORBIDDEN`、`NOT_FOUND`、`ALREADY_EXISTS`、`LIMIT_EXCEEDED`、`FEATURE_DISABLED`、`UNSUPPORTED_SYMBOL`、`IDEMPOTENCY_CONFLICT` 或 `INTERNAL_ERROR`；非业务异常对外隐藏。协议参数错误遵循 SDK 错误契约，领域错误通过 `isError: true`、结构化错误代码和文本 JSON 返回。鉴权、限流、请求大小与存储可用性错误在 HTTP 层处理。

网页现有添加流程会更新同代码的公司信息，MCP 的创建接口则返回已存在成员并保留其元数据。共享存储原语区分网页现有 upsert 与 MCP ensure-created 行为，不让新接口隐式获得编辑能力。MCP 不调用会请求 FMP/Yahoo 的 `getWatchlistData`，固定提醒创建也不获取报价。

替代方案：在 MCP 中伪造网页 Cookie 会模糊授权；复制整套业务逻辑易使校验和额度分叉；直接导出可接收用户 ID 的 Server Action 会暴露跨用户写入风险。

### 5. Persistence-based idempotency without transactions

默认收藏依靠已有 `{userId, symbol}` 唯一索引和 `$setOnInsert`；并发重复插入捕获 duplicate key 后重读。新建分组复用现有 `{userId, name}` 唯一性、10 组检查和并发回退；重复名称返回 `ALREADY_EXISTS`。分组成员添加用所有权、代码不存在和容量条件做原子 push；重复则读取原成员，避免覆盖公司名或数组。

固定提醒增加可选字段 `mcpIdempotencyKey`、`mcpRequestHash`，建立 `{userId, mcpIdempotencyKey}` 局部唯一索引，只索引键为字符串的记录，旧提醒和网页创建无键记录不受约束。键长 1–128；摘要由规范化 symbol、数值 targetPrice、condition 的固定顺序表示生成，作用域为该用户的 `create_price_alert`。

工具先鉴权并校验参数，再查同用户同键：相同摘要返回已有提醒，不同摘要报冲突。新键路径检查功能开关及额度再创建，唯一索引处理跨 Token／跨实例竞态；创建遇 duplicate key 后再次比较摘要。幂等字段和提醒一次插入，避免独立幂等账本与业务记录之间的崩溃窗口。保证随该提醒记录存在而持续，网页删除提醒后不再保留幂等占位。重放不刷新添加／到期时间，并在额度检查前返回；已获成功的创建也可在开关后来关闭后按原键返回。

现有默认收藏和激活提醒的额度为 count-before-create，跨不同代码或幂等键存在既有并发超额窗口。本变更保留此约束级别，不承诺全局严格并发配额；唯一记录与相同幂等键的并发保证必须测试。若后续要求全入口严格配额，应单独设计原子配额或事务迁移。

### 6. HTTP controls and deployment compatibility

- Token 和用户检查在每个协议请求执行，所有响应 `Cache-Control: no-store`，Token 与 Authorization 不进入日志。
- 请求流累计读取不超过 64 KiB，不仅检查可伪造的 Content-Length。解析错误不触发业务写入。
- Origin 允许配置的站点规范 origin 和可选 `MCP_ALLOWED_ORIGINS` 精确列表；拒绝其他 Origin，允许无 Origin 的原生客户端。不反射任意 origin、不允许跨域 Cookie 凭据。公开站点 origin 使用部署配置，不能信任任意 Host Header；CORS 预检只对允许 origin 返回所需方法和 Header。
- MongoDB 中按用户固定分钟窗口累计：已认证 POST 120 次／分钟，创建调用 30 次／分钟，跨该用户所有 Token 共享。预先解析只用于限额分类，业务执行仍由 SDK 和 schema 验证；批处理如 SDK 接受则逐个计算，不支持时拒绝。不能仅限制工具发现而漏掉执行。
- 当前 `isRateLimited()` 首次计数有竞态且无数据库时返回 false，不能原样作为严格 MCP 限额。新增 MCP 原子窗口计数器，以 `(userId, bucket, windowStart)` 为唯一标识原子递增，处理 upsert 重复键重试，TTL 只负责清理；存储失败返回 503。429 提供当前窗口剩余秒数的 Retry-After。
- `/api/mcp` 使用 Node runtime 作为首版验证基线；保持 Web 标准接口和现有连接绑定方式，避免引入 Express 常驻服务器。vinext/Workers 兼容性需要单独真实构建／运行证据后才能在接入文档中声明。

## Risks / Trade-offs

- **部分客户端只支持 OAuth 自动授权** → 首版文档明确限定手动 Bearer Header 客户端，不宣称 Token 等同于完整 MCP OAuth。
- **每次 Token、用户和限流检查增加 MongoDB 请求** → 使用摘要／用户／窗口索引；首版不用认证缓存，以满足撤销要求。
- **共享服务提取影响网页异常形状和 SMA 逻辑** → 原有网页测试继续通过，增加 MCP 错误／DTO 测试；不在提取时扩展网页功能。
- **未建立唯一索引前存在重放竞态** → 上线前初始化索引，索引失败时相关创建功能拒绝执行，不能静默忽略。
- **现有不同请求之间的数量检查并非全局强一致** → 明确保持现有语义，测试顺序边界和幂等键并发；不隐含新增副本集要求。
- **创建成功不代表后台通知可用** → 返回已保存状态；文档单独说明实时数据模式、Inngest 与邮件环境配置，沿用现有调度器。
- **协议版本和多运行时兼容差异** → 锁定依赖，以官方客户端执行真实 HTTP 验证，分别记录已验证环境与限制。

## Migration Plan

1. 增加可选提醒字段、Token 模型及窗口计数器，遵循 `modelOn()`，先建立 Token 摘要、提醒幂等键和计数窗口索引。无需回填旧业务数据。
2. 引入依赖并抽取共享服务，网页测试通过后加入 Token 管理面板及 HTTP 工具；构建过程不得读取 Token、连接数据库或要求生产凭据。
3. 更新 `.env.example` 的可选 Origin 配置和 `API_DOCS.md`，新增 `docs/mcp.md` 说明 Header 配置及七个工具示例。Token 由用户创建，无需部署共享密钥。
4. 执行单元／回归与真实 HTTP 协议验证，生产运行验证需用户实际数据库和后台服务，无法验证时明确记录。
5. 回滚应用版本即可移除新增入口和 UI；已有自选和提醒继续由旧版本处理。新集合和可选幂等字段可以保留，不删除用户数据或索引。曾经显示的 Token 不可恢复明文。
