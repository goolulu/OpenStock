# Spec Delta

## Purpose

为外部 AI 提供可预测的个人自选股、分组与固定价格提醒操作，使 MCP 与 OpenStock 网页共享用户数据和业务约束，并在客户端重试时避免创建重复提醒或泄露其他用户的数据。

## ADDED Requirements

### Requirement: User isolation for every operation
所有工具 MUST 仅访问 Token 所属用户的数据，用户身份 MUST NOT 由工具参数提供。涉及分组 ID 的读写 MUST 同时验证所有权；不存在、不合法和属于他人的 ID SHALL 返回相同的 `NOT_FOUND` 结果。

#### Scenario: Cross-user group insertion
- **WHEN** 用户 A 的 Token 尝试向用户 B 的分组添加股票
- **THEN** 工具返回 `NOT_FOUND`，不写入也不泄露用户 B 的任何数据

#### Scenario: Caller supplies an owner
- **WHEN** 工具参数包含 `userId` 或其他未定义字段
- **THEN** 服务端拒绝参数且不执行查询或写入

### Requirement: Read the default watchlist
`get_watchlist` SHALL 返回当前用户默认收藏中的股票代码、公司名称、添加时间及记录 ID，按添加时间降序排列；空收藏 SHALL 返回空数组。该工具 MUST NOT 查询或附带报价、新闻或公司资料。

#### Scenario: Read saved symbols without market data
- **WHEN** 用户调用 `get_watchlist`
- **THEN** 结果仅包含该用户保存的自选记录
- **AND** 不调用行情或新闻供应商

### Requirement: Add a symbol to the default watchlist
`add_to_watchlist` SHALL 接受必填 `symbol` 和可选 `company`，复用现有代码规范化规则，公司名为空时使用代码，最长 120 字符。新记录 SHALL 遵循 50 只上限；已存在的代码 SHALL 返回原记录，不覆盖公司名或添加时间，并允许在列表已满时重放。

#### Scenario: Add a normalized symbol
- **WHEN** 用户提交 `symbol: " aapl "` 且未提供公司名，当前默认收藏少于 50 只
- **THEN** 系统保存 `AAPL`，公司名为 `AAPL`，返回新增记录

#### Scenario: Repeat an existing symbol
- **WHEN** 用户再次或并发添加同一规范化代码
- **THEN** 最多存在一条该用户、该代码的记录，返回已保存记录并保留原添加时间

#### Scenario: Default watchlist is full
- **WHEN** 默认收藏已有 50 只股票，用户添加新的代码
- **THEN** 工具返回 `LIMIT_EXCEEDED` 且不创建新记录

### Requirement: Read and create named watchlist groups
`list_watchlist_groups` SHALL 返回当前用户分组的 ID、名称、成员数和已保存的股票成员，按创建时间降序排列。`create_watchlist_group` SHALL 接受 `name`，合并连续空白并执行现有 60 字符名称限制、同用户唯一名称和最多 10 组限制。

#### Scenario: Create an empty group
- **WHEN** 用户提交合法、未重复的名称且未达到分组上限
- **THEN** 创建当前用户的空分组，返回 ID、规范化名称、零成员数和空成员列表

#### Scenario: Duplicate or excessive group creation
- **WHEN** 用户创建同名分组或已拥有 10 个分组后创建新分组
- **THEN** 分别返回 `ALREADY_EXISTS` 或 `LIMIT_EXCEEDED`，且不留下额外分组

### Requirement: Add a symbol to an owned group
`add_to_watchlist_group` SHALL 接受 `groupId`、`symbol` 和可选 `company`，使用与默认自选相同的代码规范化与公司名规则，每组最多 50 只。重复添加 SHALL 返回原成员，不覆盖其公司名或添加时间；并发添加 MUST NOT 覆盖已存在成员。

#### Scenario: Add a group member
- **WHEN** 用户向自己未满的分组添加合法新股票
- **THEN** 该股票加入指定分组，默认收藏不因此增加记录

#### Scenario: Group capacity or duplicate
- **WHEN** 分组已有 50 只股票
- **THEN** 添加新代码返回 `LIMIT_EXCEEDED`，重复添加已存在代码仍可返回原成员

### Requirement: Read price alert records
`list_price_alerts` SHALL 返回当前用户的提醒记录，包含 ID、代码、目标类型、目标价格、条件、激活／触发标志、到期及创建时间；已有均线提醒还 SHALL 返回其周期，但不查询均线或行情。结果 SHALL 按创建时间降序稳定分页，`limit` 默认为 50、最大 100，并返回不透明的下一页游标。

#### Scenario: Read existing alerts when creation is disabled
- **WHEN** 当前数据模式关闭提醒创建，持有 `alerts:read` 的用户读取提醒
- **THEN** 系统仍返回其已有提醒记录，包括已触发、已到期及均线提醒
- **AND** 不发起行情、历史价格或均线计算请求

#### Scenario: Read subsequent pages
- **WHEN** 用户使用上次结果返回的下一页游标读取后续提醒
- **THEN** 系统仅返回该用户该排序位置之后的记录，时间相同的记录仍按稳定顺序分页

### Requirement: Create fixed price alerts using existing business rules
`create_price_alert` SHALL 接受 `symbol`、正且有限的数值 `targetPrice`、`condition: ABOVE|BELOW` 和必填 `idempotencyKey`。系统 MUST 执行现有提醒代码校验、支持市场、创建开关和 50 个激活提醒上限；记录使用服务端的激活、未触发及 90 天到期默认值，不接受自定义状态、有效期或均线创建参数。

#### Scenario: Create an alert without quoting
- **WHEN** 提醒功能开启、代码合法且受支持、额度可用，用户提交合法创建参数
- **THEN** 系统保存固定价格提醒，返回记录及 USD 阈值口径
- **AND** 不获取当前报价或发送即时提醒邮件

#### Scenario: Creation disabled or unsupported
- **WHEN** 功能开关关闭，或提交现有提醒功能不支持的代码
- **THEN** 工具分别返回 `FEATURE_DISABLED` 或 `UNSUPPORTED_SYMBOL`，且不创建提醒

#### Scenario: Reject invalid price or extra fields
- **WHEN** 目标价为零、负数、非有限数、数值字符串，或参数包含均线类型、激活状态、触发状态或到期时间
- **THEN** 工具拒绝参数且不创建提醒

### Requirement: Idempotent alert creation
幂等键 SHALL 为 1 至 128 字符的字符串，以当前用户和创建工具为作用域。相同键与相同规范化参数的重试 MUST 返回相同提醒 ID；同键不同参数 MUST 返回 `IDEMPOTENCY_CONFLICT`。保证持续至该提醒记录被删除，所有重放仍 MUST 校验当前 Token 和权限。

#### Scenario: Retry after a lost response
- **WHEN** 首次创建已保存但客户端丢失响应，再次提交相同键和参数
- **THEN** 返回原提醒，即使用户此时已达到激活提醒上限，且不延长到期时间

#### Scenario: Concurrent retry
- **WHEN** 同一用户通过不同 Token 并发提交相同键和参数
- **THEN** 最多创建一条提醒，成功响应指向同一提醒 ID

#### Scenario: Conflicting replay
- **WHEN** 同一用户复用已有键并改变代码、价格或条件
- **THEN** 返回 `IDEMPOTENCY_CONFLICT`，且不修改原提醒

### Requirement: Shared website behavior and notification delivery
MCP 创建的数据 SHALL 使用现有自选和提醒存储，在网页刷新后可见，并通过现有提醒调度和邮件机制处理。现有网页功能及其均线提醒 SHALL 保持可用；创建成功 MUST NOT 被描述为已经触发或已经送达邮件。

#### Scenario: MCP-created alert appears in the website
- **WHEN** 用户通过 MCP 创建提醒后刷新自选页面
- **THEN** 新提醒显示在该用户的提醒列表中，并由现有调度器按原规则检查
