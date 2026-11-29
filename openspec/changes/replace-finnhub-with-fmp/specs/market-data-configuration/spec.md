# Spec Delta

## Purpose

为 OpenStock 的市场数据迁移规定可重复的运行和部署配置行为，使操作者可以仅通过 GitHub 配置 FMP 凭据并自动生成服务器环境文件。该能力约束配置校验、凭据保密、旧变量迁移及对实际数据权限和报价来源的准确说明，避免部署配置与运行代码不一致。

## ADDED Requirements

### Requirement: FMP uses a single server-only credential
应用与部署检查 SHALL 以非空的 `FMP_API_KEY` 作为市场数据凭据。旧 Finnhub 变量、推导出的多 Key 别名及 `NEXT_PUBLIC_` 形式的 Key SHALL 不满足此检查，也不得作为 FMP 调用的凭据来源。

#### Scenario: FMP key is configured
- **WHEN** 配置了 `FMP_API_KEY` 及其余必填应用配置
- **THEN** 市场数据凭据检查通过，原有应用必填配置计数保持正确

#### Scenario: Only a legacy or unsupported key is configured
- **WHEN** 仅配置 `FINNHUB_API_KEY`、`FINNHUB_API_KEYS`、`NEXT_PUBLIC_FINNHUB_API_KEY`、`FMP_API_KEYS` 或 `NEXT_PUBLIC_FMP_API_KEY`
- **THEN** 检查失败并明确提示配置 `FMP_API_KEY`，不会将旧变量当作已迁移

### Requirement: Actions generates runtime configuration without manual environment management
GitHub 部署 SHALL 从 `FMP_API_KEY` Secret 生成应用的运行配置；可选 `FMP_API_BASE_URL` Variable SHALL 在配置时一并传递。操作者 SHALL 无需登录目标服务器编辑 `.env`，并在部署连接前得到必填配置缺失提示。

#### Scenario: Deploy using repository settings
- **WHEN** 已配置完整的 GitHub Secrets 和 Variables 并触发部署
- **THEN** Actions 自动生成并通过 SSH 传递当前版本所需的应用环境配置，其中包括 FMP Key
- **AND** 缺省供应商地址为 `https://financialmodelingprep.com/stable`

#### Scenario: Missing key fails before server changes
- **WHEN** Actions 未获得有效的 `FMP_API_KEY`
- **THEN** 配置生成失败且提示缺失的变量名称，不继续连接服务器发布本次版本

#### Scenario: Configuration contains special characters
- **WHEN** Key 或其他应用配置包含美元符号、引号或反斜杠等字符
- **THEN** 自动生成的 Compose 配置保留其实际值，不发生意外变量替换

### Requirement: Credential handling remains private
FMP Key SHALL 仅用于服务端请求和私有运行配置，不进入客户端包、浏览器响应、Docker 构建参数或日志。生成的服务器配置 SHALL 具有仅部署用户可读写的权限，且不包含 SSH 私钥等部署连接凭据。

#### Scenario: Image is built and served
- **WHEN** 使用已生成配置构建镜像并向浏览器提供行情
- **THEN** API Key 不在镜像构建参数、客户端资源或行情响应中出现，运行环境文件不进入构建上下文

#### Scenario: Provider request fails with credential-bearing context
- **WHEN** FMP 请求失败且原始异常或响应正文包含 Key
- **THEN** 部署和应用日志只输出清理后的错误，不记录该 Key 或带 Key 的完整 URL

### Requirement: Operators receive an accurate migration and entitlement guide
环境示例、配置检查、部署说明、API 文档和产品文案 SHALL 一致说明 FMP 配置、现有市场范围和套餐限制。资料 SHALL 不把原 Finnhub 的每 Key 限额、多 Key 轮换或免费实时数据承诺归给 FMP。

#### Scenario: Operator follows the migration guide
- **WHEN** 操作者从原 Finnhub 版本切换至 FMP 版本
- **THEN** 文档要求配置 `FMP_API_KEY`，说明旧变量已停用，并列明报价、新闻、资料和指标权限需按实际 FMP 套餐确认
- **AND** 文档区分应用 15 秒刷新频率与供应商实际数据时效，不承诺免费档提供实时行情

#### Scenario: User reads provider and measurement descriptions
- **WHEN** 用户查看英文、波兰文或阿拉伯文支持的行情及指标说明
- **THEN** 当前供应商文案一致显示 FMP，明确加密货币 USD 参考价与 TTM 股息率语义
- **AND** 历史更新记录可以保留原供应商名称，不能被误写成新的测试或支持承诺

### Requirement: Migration validation distinguishes fixtures from live access
迁移验收 SHALL 区分本地契约／模拟验证和使用实际 FMP Key 的联调。没有真实 Key 的检查结果 SHALL 不被描述为已验证实际套餐、市场覆盖或生产可用性。

#### Scenario: Only simulated responses are available
- **WHEN** 验证使用官方响应样例和可控 HTTP 模拟服务
- **THEN** 报告明确其证明的是请求与数据处理行为，并列明实际 FMP 权限仍需联调

#### Scenario: Live credentials are available for release validation
- **WHEN** 操作者提供受控环境中的实际 FMP Key 并执行联调
- **THEN** 报告逐项记录报价、搜索、资料、新闻和股息率的可用性，不输出凭据
