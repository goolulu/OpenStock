# Proposal

## Why

OpenStock 当前已提交版本依赖 Finnhub 提供报价、搜索、公司资料和新闻，用户希望统一改用 Financial Modeling Prep（FMP）。需要将接口、数据单位、市场代码和部署配置一起迁移，避免只替换 Key 后出现无数据、错误市值或错误提醒口径。

## What Changes

- 使用 FMP Stable API 提供股票搜索、报价、公司资料、股息率、个股新闻和最新股票新闻；应用不再向 Finnhub 发起请求。
- 保留应用现有报价字段和页面调用职责，在适配层转换 FMP 数据：市值归一为百万单位，TTM 股息率转换为百分数，新闻转换为统一文章格式。
- 保留请求超时、并发限制、请求合并、共享缓存和失败冷却；套餐权限不足、限流、无效响应和缺失数据不得伪装为有效报价。
- 股票和加密货币都迁移至 FMP。兼容已有 `BRK.B`、`BINANCE:BTCUSDT` 等自选股及图表代码，不重写用户保存的代码。
- **BREAKING**：加密货币原生价格及提醒使用 FMP 的 USD 参考报价，页面、邮件和说明明确区分 USD 报价与 Binance USDT 图表；已有提醒阈值数值不自动换算，迁移说明要求用户核对。
- **BREAKING**：股息率采用 FMP TTM 口径，不再表示 Finnhub 的预期年化股息率；相关界面说明同步更新。
- **BREAKING**：GitHub Actions 和运行配置改为服务端 `FMP_API_KEY`，不再接受旧 Finnhub Key 或其公开变量别名；不继承旧的多 Key 配额宣传。
- 更新消费者引用、环境检查、英文／波兰文／阿拉伯文文案及部署文档。现有 TradingView 图表、Yahoo 延迟行情／均线历史数据、MongoDB 和 Inngest 调度机制继续按各自职责工作。

## Capabilities

### New Capabilities

- `market-data`: 统一的市场数据访问契约，覆盖 FMP 请求、响应归一、搜索、报价、资料、新闻、股息率、代码兼容及错误降级。
- `market-data-configuration`: 市场数据供应商凭据的服务端配置、GitHub 部署传递、校验及套餐／数据来源说明。

### Modified Capabilities

无。项目当前尚未登记主规格；本变更将为已有行为和本次迁移新增上述规格。

## Impact

- 数据层：`lib/actions/fmp.actions.ts`、`lib/fmp-client.ts`、`lib/fmp.ts`；替换已提交版本的 `lib/actions/finnhub.actions.ts`。
- 消费者：股票页、首页行情卡、自选股、搜索、`app/api/quotes/route.ts`、价格提醒、Inngest 周报及相关类型、市场范围和格式化工具。
- 配置与说明：`.github/workflows/docker-image.yml`、`scripts/render-deploy-env.py`、`scripts/check-env.mjs`、`.env.example`、Dockerfile 注释、README、API_DOCS、MARKET_SUPPORT 及产品文案。
- 验证：数据单位／代码映射、搜索授权、真实 HTTP 模拟、错误与缓存行为、环境检查和现有提醒回归；真实套餐权限需持有 FMP Key 后另行验证。
- 当前工作区已存在中断前产生的未提交迁移草稿，含批量替换后的文档和测试不一致。它们是待审查的实现输入，不代表任务完成；本次提案流程不继续修改业务代码，也不将这些草稿视为验证通过。
