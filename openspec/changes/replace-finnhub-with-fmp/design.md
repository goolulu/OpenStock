# Design

## Context

动机与变更范围见 `proposal.md`；验收契约见两个增量规格。项目使用 Next.js 15、React 19、TypeScript、MongoDB 和 Inngest，现有页面、报价 API、提醒及周报共享市场数据访问函数。

已提交版本将请求、缓存、类型转换和业务组合放在 `lib/actions/finnhub.actions.ts` 中。页面和实时组件依赖 `c/d/dp/h/l/o/pc/t` 报价结构；`formatNumber` 及自选股表格假定公司市值是百万单位。`lib/markets.ts` 限定原生报价和提醒的市场范围，TradingView 及 Yahoo 提供其他展示与历史数据。

工作区已有中断前的迁移草稿：新增 `lib/fmp.ts`、`lib/fmp-client.ts`、`lib/actions/fmp.actions.ts`，并批量更新了消费者和文案。它尚未完成验证，存在可定位的问题：

- `__tests__/check-env.test.ts` 仍将 `FMP_API_KEYS`、`NEXT_PUBLIC_FMP_API_KEY` 视为有效别名，与当前检查脚本不一致。
- README 和 API_DOCS 仍有继承自 Finnhub 的 Key 轮换、每 Key 配额、错误 Base URL 等描述；MARKET_SUPPORT 还把旧测试日期误归给 FMP。
- 新闻适配草稿将无时区 `publishedDate` 直接视为 UTC，尚无供应商时区证据。
- 加密货币标签、提醒阈值解释及 TTM 文案尚需在所有消费者及语言中补齐。

这些草稿需要在 apply 阶段逐项审查，不作为已经完成的验收成果。本轮只创建规划文件。

## Goals / Non-Goals

**Goals:**

- 将协议访问、供应商数据转换和页面级数据组合分层，让消费者继续依赖稳定的数据契约。
- 在单 Key、受限配额场景下避免重复请求，保留现有按数据模式控制的缓存行为。
- 将币种、单位、代码、指标口径和不可用状态作为可验证的数据边界。
- 让当前 GitHub → SSH → 目标服务器 Compose 构建部署链路可自动传递 FMP 配置。

**Non-Goals:**

- 不建立 Finnhub／FMP 动态切换平台，也不在失败时调用 Finnhub。
- 不扩展其他国家市场的原生报价和提醒权限，不购买套餐，不改变 TradingView 的授权范围。
- 不替换 MongoDB、Inngest、Yahoo 历史数据或邮件供应商，不在此变更中迁移自托管 Inngest。
- 不批量重写自选股／提醒存储标识，不自动换算既有加密货币阈值，不改变均线周期算法。

## Decisions

### 1. 使用 FMP Stable 接口并维持现有消费者契约

采用三层结构：

| 层 | 目标文件 | 责任 |
|---|---|---|
| HTTP 客户端 | `lib/fmp-client.ts` | 凭据注入、超时、并发、合并、缓存、冷却和错误清理 |
| 纯数据适配 | `lib/fmp.ts` | 报价、资料、股息率、新闻、代码及交易所转换 |
| Server Actions | `lib/actions/fmp.actions.ts` | 登录保护、页面组合、自选股新闻选择、Yahoo 补充数据 |

页面、API 和任务统一迁移至新的 Actions 路径；导出的业务操作保持现有职责。不保留旧凭据兼容路径，避免部署看似成功却仍使用旧服务。

接口映射采用以下契约，并在实现时核对实际套餐权限：

| 需求 | FMP Stable 路径 | 处理 |
|---|---|---|
| 报价 | `/quote?symbol=...` | 将数组中的匹配证券归一为现有报价字段 |
| 公司资料 | `/profile?symbol=...` | 资料映射、市值除以 `1_000_000` |
| TTM 股息率 | `/ratios-ttm?symbol=...` | `dividendYieldTTM * 100`，缺失与零区分 |
| 代码／名称搜索 | `/search-symbol`、`/search-name` | 登录后执行，独立容错、合并去重、限制 15 条 |
| 自选股新闻 | `/news/stock?symbols=...` | 多证券查询、归一、轮流选取、最多 6 条 |
| 最新股票新闻 | `/news/stock-latest` | 无个股结果时回退、按 URL 去重及时间排序 |

认证使用服务端查询参数 `apikey`。页面输出不包含该参数；错误消息不能直接透传带凭据的异常或响应正文。

**考虑的替代方案：**只改旧文件中的 Base URL／Key 会留下响应形状和单位错误；继续保留名为 Finnhub 的主实现会混淆维护与部署。直接全面改写页面字段则扩大迁移面，因此使用适配层归一。

### 2. 保留历史标识，明确新的报价语义

- 自选股、命名列表和 URL 继续保留现有代码。已确认的美股类别股在边界处转换，例如 `BRK.B ↔ BRK-B`，不把国际市场后缀盲目当作类别股。
- 对明确支持的 `BINANCE:<asset>USDT` 代码，请求 FMP `<asset>USD`。反向映射必须有加密资产类型或交易所证据，不能仅因股票代码以 `USD` 结尾就将其当作加密货币。
- 用户已确认股票和加密货币均迁移。原生报价、行情卡、自选股、提醒编辑及邮件使用 USD 参考价语义；图表仍可以显示 Binance USDT 交易对，需说明来源差异。
- 不支持的币对、无对应资产或供应商返回不匹配代码时，返回不可用，不替换为另一个资产。
- 既有提醒的阈值数值保持不变；发布说明要求核对旧阈值。检查器与创建提醒时读取同一 FMP 报价，避免内部价格来源不一致。
- 股息率文案明确 TTM。现有财务指标中的有效零值与缺失值分开处理。

**考虑的替代方案：**批量改写数据库代码会影响图表、链接和用户已有记录；继续把 FMP USD 标成 Binance USDT 则隐瞒了报价口径变化，均不采用。

### 3. 缓存保护配额，失败不产生有效假行情

保留一小时／15 秒报价 TTL、24 小时资料缓存、一小时指标缓存、30 分钟搜索缓存和 5 分钟新闻缓存。相同资源共享进行中的请求；供应商并发限制为 2，等待者按可预测顺序获取槽位，请求超时为 5 秒。

缓存键不包含 API Key。请求错误进入 60 秒资源冷却；429 还触发共享冷却，避免更换证券后持续打满同一 Key。刷新失败时可继续使用已有报价，但不得更新其供应商时间戳。没有可用缓存时返回明确缺失值。

HTTP 401／402／403、429、5xx、网络错误、超时、无效 JSON 和 HTTP 200 错误对象分别纳入模拟验证。只接受符合当前接口预期的数组及字段；不将未知响应解读为有效零值。

**考虑的替代方案：**逐用户无缓存请求会迅速消耗配额；失败后无限重试或使用本地时间制造新鲜数据会误导消费者。多 Key 轮换不是本次单 Key 迁移的前提。

### 4. 优先复用按证券请求，避免隐含额外套餐依赖

交易所优先来自缓存的公司资料，已知静态证券可用已确认的交易所映射，必要时读取报价中的交易所。不给未知证券猜测交易所，也不为了替代旧全美代码表新增必须购买的全量／批量数据能力。

保留现有 US 股票和支持的加密货币原生报价范围；其他市场继续走现有图表或 Yahoo 路径。FMP 的更广覆盖以后通过独立变更开放。

**考虑的替代方案：**全量证券下载或批量报价可能需要不同套餐并改变请求成本，不能仅因接口存在就作为部署必需项。

### 5. 运行配置只保留明确的 FMP 入口

GitHub Secret `FMP_API_KEY` 映射为生成器输入 `APP_FMP_API_KEY`，再写入仅部署用户可读写的 release `.env`。可选 Variable `FMP_API_BASE_URL` 支持 Stable 兼容的本地模拟服务；缺省为官方 `/stable` 地址。

`scripts/check-env.mjs` 与 `scripts/render-deploy-env.py` 对 `FMP_API_KEY` 使用相同必填判断。旧 Finnhub 名称可以产生迁移提示，但不作为有效 FMP 凭据；不新增 `NEXT_PUBLIC_FMP_API_KEY` 或 `FMP_API_KEYS` 别名。Docker 构建只接收既有数据模式参数，凭据仍由运行时注入。

**考虑的替代方案：**让 Key 作为公开构建变量或把 GitHub 所有 Secrets 整包传递，会扩大暴露范围；让用户维护服务器 `.env` 则不符合当前已确定的部署流程。

### 6. 验证分为契约、HTTP 路径和实际权限三层

纯适配测试覆盖数值单位、空值、代码和新闻格式。HTTP 模拟使用官方接口样例，验证真实请求路径、参数、鉴权、缓存合并、超时与失败处理；现有提醒、搜索授权、报价 API、i18n 和配置检查做相应回归。

只有拥有受控环境中的真实 Key 后，才执行低调用量联调，验证当前套餐下的报价、资料、搜索、新闻和 TTM 指标。模拟通过不等于套餐或生产可用性已经确认。

现有环境中的 Linux Node 无法启动，但已确认 Windows Node 22.15.0 可用，且上轮已安装依赖。apply 阶段先使用可运行的 Node 环境完成必要检查，不修改生产依赖来规避本地运行环境问题。

## Risks / Trade-offs

- [FMP 免费档／套餐不覆盖当前功能] → 在文档中明确功能权限与配额，真实 Key 联调逐项记录；不承诺刷新频率等于实际数据时效。
- [市值、股息率和 USD／USDT 口径错误] → 采用明确的单位断言和跨消费者场景测试，UI／邮件同步标注，既有阈值不自动换算。
- [无时区新闻时间被错误解释] → 在实现新闻适配前核对供应商时间约定并记录来源；具有偏移的时间尊重原偏移，无偏移时间使用核实后的固定策略。草稿中的 UTC 假设不能单独作为验收证据。
- [接口降级被当作有效零价] → 验证适配层、接口和页面对不可用数据的处理；提醒只能使用有效正数价格。
- [重试与缓存导致 API Key 泄露] → 缓存使用无凭据资源键，日志只保留已清理的错误类别与状态码，真实 Key 不进入测试夹具。
- [批量替换留下错误宣传或未引用类型] → 对当前工作区草稿逐文件复核，修复旧别名测试、错误官网地址、免费额度宣传和来源说明；历史 changelog 保留历史事实。
- [状态表或轮换等无关功能扩大范围] → 本次只完成单一供应商迁移，其他调度、数据库和邮件服务不变更。

## Migration Plan

1. 在 apply 阶段将当前草稿与已提交基线比较，按两个规格整理实现和不一致的测试／文档，不将草稿直接视为完成。
2. 实现并验证 FMP 适配、客户端、消费者及完整的配置链路，完成必要静态检查与回归。
3. 操作者在 GitHub 配置 `FMP_API_KEY`；其他必填 MongoDB、认证和部署配置沿用。配置地址覆盖项仅在确有需要时填写。
4. 受控环境使用低调用量进行真实权限联调，完成 USD 参考价、TTM 口径和既有提醒阈值的上线说明。未经验证的权限标记为未验证。
5. 用户明确要求发布时再提交／推送，以现有 Actions 构建部署；核对股票、自选股、新闻、加密货币和提醒执行结果。
6. 如需回滚，重新部署保留的旧 release。部署脚本保留了 release 配置，应确认回滚版本仍具备对应的 Finnhub 凭据；无需回滚数据库代码标识。成功验证后再按操作者策略清理旧凭据和版本。

## Open Questions

- 当前用户 FMP 套餐的精确端点权限与可用代码列表尚未知，使用真实 Key 的联调会确定；无需改变适配层架构或本次约定的市场范围。
- FMP Stable 新闻字段未附时区时的准确时间约定需要从供应商文档或支持渠道确认。新闻适配验收以确定性、正确的时间为标准，未确认前不能把当前草稿的 UTC 解释报告为已验证行为。

## References

- [FMP Stable Quickstart](https://site.financialmodelingprep.com/developer/docs/quickstart)：认证、Base URL、搜索、报价和资料。
- [FMP Stock Quote](https://site.financialmodelingprep.com/developer/docs/stable/quote)：字段含义及报价返回样例。
- [FMP TTM Ratios](https://site.financialmodelingprep.com/developer/docs/stable/metrics-ratios-ttm)：股息率比例字段。
- [FMP Search Stock News](https://site.financialmodelingprep.com/developer/docs/stable/search-stock-news)：个股新闻字段及多证券参数。
- [FMP Market News](https://site.financialmodelingprep.com/datasets/market-news)：最新股票新闻接口。
- [FMP Pricing](https://site.financialmodelingprep.com/pricing-plans)：配额、数据权限及展示授权应按实际套餐核对。
