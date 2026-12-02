# Tasks

## 1. Runtime configuration

- [x] 1.1 安装并锁定相互兼容的 Better Auth 和 OAuth Provider 1.7.x 补丁版本。通过依赖树、类型检查与现有 `auth.test.ts` 验证网站认证加载正常。
- [x] 1.2 增加默认关闭的 OAuth 配置校验，将变量和密钥接入 `.env.example`、GitHub Actions 与 `render-deploy-env.py`。验证有效 HTTPS、现有 HTTP、缺少字段和错误配置四种状态，以及密钥不会出现在部署输出中。

## 2. Authorization server and discovery

- [x] 2.1 在现有 Better Auth 实例启用仅面向当前 MCP 资源的 OAuth Provider，限制公开端点及授予方式。用真实 HTTP 验证资源与授权服务器的发现文档、`S256` 和认证方式声明、禁用状态及代理转发下的公开 URL。
- [x] 2.2 为现有 MongoDB 增加注册需要的唯一索引和受限设置操作。验证普通用户无权登记、设置账号可创建指定客户端、重复或并发登记不产生重复记录，且部分资源绑定失败后可安全重试。补充客户端配置和更新步骤。
- [x] 2.3 实现授权、兑换与撤销路径的协议约束。用真实 MongoDB 和 HTTP 测试错误回调、错误资源、客户端认证、S256 校验、授权响应 `state` 与 `iss`、授权码并发兑换最多成功一次、刷新轮换、旧值重放及撤销后令牌失效。

## 3. Login continuation and consent

- [x] 3.1 将 Better Auth 的签名授权请求接入邮箱密码和已启用社交登录的续接。验证未登录用户能回到同一授权请求、普通登录进入 Dashboard、伪造续接或已撤销网页会话无法授权。
- [x] 3.2 实现同意页面和项目现有语言的权限文案。验证客户端、当前账号与范围展示准确，允许和拒绝走预期回调，超出注册范围返回 `invalid_scope`，新增写权限触发再次同意。

## 4. MCP credential verification

- [x] 4.1 接入两种 Bearer 验证分支和 OAuth 发现挑战。用 HTTP 测试 OAuth 开关、合法与无效凭证、错误资源或客户端、刷新令牌、过期或被撤销令牌、已删除用户与存储故障。回归已有个人 Token 的签发、连接和撤销。
- [x] 4.2 复用现有工具范围和用户限流。验证 OAuth 的工具发现与 `insufficient_scope` 挑战、个人 Token 权限错误兼容、跨用户数据隔离、两种凭证共享读写额度及现有 Origin 和请求体限制。
- [x] 4.3 为配置、签发、验证失败与撤销补充可诊断日志，回归 OAuth 响应不缓存。用合成凭证断言日志、错误与部署输出不包含授权码、密钥、会话或令牌原文。更新 `docs/mcp.md` 中的鉴权说明和回滚步骤。

## 5. End-to-end verification

- [x] 5.1 走一次真实 HTTP 与 MongoDB 的签入、同意、兑换、`initialize`、`tools/list`、`get_watchlist`、刷新及撤销全链路，并运行相关 MCP、认证、部署渲染测试、类型检查和 Next.js 构建。
- [ ] 5.2 在具有已授权测试账号和公网 HTTPS 的 OpenStock 实例上，从 ChatGPT 添加并安装自定义 MCP 插件。完成拒绝与允许各一次，核验工具发现并通过 `get_watchlist` 读取该测试账号的自选股，记录验收结果。

## Workflow follow-up

- 归并 `add-mcp-oauth` 的增量前，先将已完成的 `add-mcp-server` 基线归并到主规格，使 `mcp-access` 中的被修改要求有对应基线。
