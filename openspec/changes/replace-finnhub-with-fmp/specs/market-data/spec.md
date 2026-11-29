# Spec Delta

## Purpose

为 OpenStock 提供与页面、自选股和提醒一致的市场数据访问契约，规定 FMP 数据如何归一、兼容既有代码并处理不可用状态。该能力同时明确股票和加密货币的报价来源及币种，使用户不会把参考价、图表价或缺失数据误认为同一种有效行情。

## ADDED Requirements

### Requirement: FMP supplies native stock quotes
系统 SHALL 使用 FMP 提供原生股票报价，并向既有页面与报价接口提供价格、涨跌额、涨跌百分数、日内高低、开盘价、前收盘价及成交时间。缺失或无效值 SHALL 保持不可用，不得生成虚假的当前价格或成交时间。

#### Scenario: Normalize a valid stock quote
- **WHEN** FMP 返回 AAPL 的价格、涨跌、日内范围和 Unix 秒时间戳
- **THEN** 股票页、自选股、行情卡及报价接口读取到相同语义的 `c`、`d`、`dp`、`h`、`l`、`o`、`pc`、`t` 字段
- **AND** `changePercentage=1.5` 显示为 `1.50%`，不再乘以 100

#### Scenario: Missing or invalid quote remains unavailable
- **WHEN** 响应为空、缺少有效正数价格、存在非有限数字或返回了不匹配的证券代码
- **THEN** 消费者将对应数据视为不可用，不将其显示为有效零价，也不据此触发提醒

### Requirement: Company data preserves display units
系统 SHALL 将 FMP 公司资料映射为名称、代码、币种、行业、交易所、图片、网站和市值。市值 SHALL 采用当前消费者约定的百万单位，仅转换一次；无法取得的资料 SHALL 允许页面以代码或占位内容呈现。

#### Scenario: Market capitalization is converted once
- **WHEN** FMP 返回市值 `3000000000000`
- **THEN** 数据访问结果中的百万单位市值为 `3000000`，最终页面显示约 `3.00T`

#### Scenario: Company profile is unavailable
- **WHEN** FMP 没有证券资料或当前 Key 无权读取资料
- **THEN** 页面保留证券代码及其他可用行情，缺失字段显示占位内容

### Requirement: Dividend yield declares its TTM basis
系统 SHALL 将 FMP TTM 股息率的小数比例转换为展示百分数，并在支持的语言中明确其 TTM 口径。缺失数据 SHALL 与有效的零股息率区分。

#### Scenario: Convert a fractional TTM yield
- **WHEN** FMP 返回 `dividendYieldTTM=0.025`
- **THEN** 页面显示 `2.50%`，并说明这是 TTM 股息率

#### Scenario: Distinguish zero and missing yield
- **WHEN** FMP 分别返回股息率 `0` 和缺失股息率
- **THEN** 前者显示 `0.00%`，后者显示不可用占位内容

### Requirement: Stock search preserves authorization and useful results
系统 SHALL 在无查询词时返回静态热门证券，不消耗供应商请求。用户输入查询词时 SHALL 要求有效登录，并支持按代码和名称查找、合并去重及最多返回 15 条结果。

#### Scenario: Empty search does not contact FMP
- **WHEN** 搜索面板首次打开且没有查询词
- **THEN** 显示静态热门证券，且不请求 FMP

#### Scenario: Unauthorized search does not spend quota
- **WHEN** 未登录调用方提交非空查询词
- **THEN** 不发起 FMP 搜索请求，也不返回受保护的动态搜索结果

#### Scenario: Search endpoints have overlapping or partial results
- **WHEN** 已登录用户查询代码或公司名，两个搜索结果重叠或其中一个搜索请求失败
- **THEN** 系统返回其余有效结果，按证券去重，最多 15 条

### Requirement: Stored symbols and chart identities remain compatible
系统 SHALL 兼容已有自选股、列表、提醒和 URL 中的证券代码，在访问供应商时转换代码，并保持原有存储标识与 TradingView 图表身份。不支持的代码 SHALL 明确不可用，不得映射为其他资产。

#### Scenario: Share-class symbols retain their application identity
- **WHEN** 用户访问已有 `BRK.B` 自选股
- **THEN** 供应商请求使用 FMP 对应的 `BRK-B`，应用关联的自选股和 URL 仍使用 `BRK.B`

#### Scenario: TradingView receives the appropriate US exchange
- **WHEN** 股票或 ETF 的资料或报价中存在可识别的交易所
- **THEN** 技术指标组件使用正确的 TradingView 交易所前缀，未知交易所不被随意猜测

### Requirement: Crypto quotes and alerts explicitly use USD reference prices
系统 SHALL 将支持的既有 Binance USDT 图表代码关联到 FMP 对应的 USD 参考报价，并在原生行情、提醒编辑、提醒邮件和数据说明中明确 USD 口径。既有提醒阈值的数值 SHALL 保持原值，不得静默按 USDT 与 USD 等价进行换算。

#### Scenario: Existing crypto watchlist is read after migration
- **WHEN** 用户查看已保存的 `BINANCE:BTCUSDT`
- **THEN** 原生报价查询 FMP 的 `BTCUSD`，图表仍识别原 Binance 交易对
- **AND** 原生价格注明 FMP USD 参考价，不能标注为 Binance USDT 成交价

#### Scenario: Crypto price alert uses the displayed currency
- **WHEN** 用户创建或接收一个支持的加密货币价格提醒
- **THEN** 当前价格、阈值和提醒文案采用 USD 参考价语义，且文档提示核对迁移前已有阈值

#### Scenario: Unsupported crypto pair is not silently reinterpreted
- **WHEN** 用户提交无法明确映射的代码，例如 `BINANCE:ETHBTC`
- **THEN** 系统不将其映射为 `ETHUSD`，也不创建依赖该错误映射的新提醒

### Requirement: News is normalized and remains usable on partial failure
系统 SHALL 提供个股新闻和最新股票新闻，并保留标题、摘要、来源、URL、时间、关联代码和图片。时间解析 SHALL 采用明确且可复现的时区策略；文章 SHALL 按来源 URL 去重，列表最多 6 条。

#### Scenario: Watchlist news balances companies
- **WHEN** 多个自选股均有可用新闻
- **THEN** 列表按证券轮流选取文章，去重后按发布时间倒序展示，最多 6 条

#### Scenario: News normalization handles partial fields
- **WHEN** 文章缺少图片或正文，但具有有效标题、HTTP(S) URL 和可解析时间
- **THEN** 仍可展示文章，摘要可使用标题，缺失图片不导致整批新闻丢失

#### Scenario: Company news fails but latest news is available
- **WHEN** 个股新闻不可用而最新股票新闻可用
- **THEN** 返回可用的最新新闻；若两者均不可用，返回空列表且页面继续渲染

#### Scenario: News dates do not depend on host timezone
- **WHEN** 相同供应商时间字段分别在 UTC 和 Asia/Shanghai 服务器上解析
- **THEN** 得到相同的文章时间戳和排序结果

### Requirement: Provider failures are bounded and protect credentials
系统 SHALL 对供应商请求设置超时和并发上限，并处理权限错误、限流、网络失败、无效 JSON 及带错误对象的 HTTP 200 响应。日志与用户可见错误 SHALL 不包含 API Key、带凭据的完整 URL 或供应商回显的敏感响应内容。

#### Scenario: Provider returns an HTTP or payload error
- **WHEN** FMP 返回 HTTP 401、402、403、429、5xx，或 HTTP 200 携带错误对象
- **THEN** 系统按数据不可用处理并产生不含凭据的诊断，不自动回退至 Finnhub

#### Scenario: Provider does not respond
- **WHEN** 请求超过配置的最长等待时间
- **THEN** 请求被终止，释放执行槽位，页面或任务按对应的不可用结果继续处理

#### Scenario: Caller identity still protects the quotes endpoint
- **WHEN** 未登录或超过每用户配额的调用方请求批量报价接口
- **THEN** 分别得到 HTTP 401 或 429，且不为被拒绝的请求消耗 FMP 配额

### Requirement: Shared caching avoids redundant provider calls
系统 SHALL 合并同一资源的并发请求，并按照现有数据模式共享报价缓存：cached 为一小时、realtime 为 15 秒。近期失败或供应商限流 SHALL 触发冷却；已有可用缓存可以在刷新失败时继续提供，且 SHALL 保留真实的数据时间戳。

#### Scenario: Concurrent consumers request the same quote
- **WHEN** 多个用户同时读取同一证券的有效共享缓存，或同时触发首次加载
- **THEN** 使用缓存或共享同一进行中的请求，不按用户重复访问供应商

#### Scenario: Refresh fails after a successful load
- **WHEN** 已有报价缓存过期且 FMP 刷新失败
- **THEN** 可以继续返回旧报价及其原始时间，不把旧报价伪装成新成交

### Requirement: Existing secondary data sources retain their responsibilities
系统 SHALL 保留现有 TradingView 图表、Saudi／Polish Yahoo 延迟报价及 Yahoo 均线历史数据路径。本次迁移 SHALL 不将 FMP 套餐可能支持的其他市场自动纳入原生报价和提醒范围。

#### Scenario: A secondary-source market is viewed
- **WHEN** 用户访问现有 Saudi 或 Polish 页面，或请求已有均线历史序列
- **THEN** 继续通过其既有 Yahoo 数据路径取数，不依赖新增 FMP 市场权限
