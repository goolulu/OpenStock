# Proposal

## Why

OpenStock 的 `/api/mcp` 目前要求客户端附加个人 API Token。ChatGPT 的自定义 MCP 表单提供 OAuth 登录，需要服务端发现、授权和换取令牌的流程，用户才能以自己的 OpenStock 账号直接连接。

## What Changes

- 在公网 HTTPS 部署上为 `/api/mcp` 提供 OAuth 2.1 发现和授权码流程。首个目标客户端是 ChatGPT，使用预注册客户端和 S256 PKCE。
- 通过现有 OpenStock 登录确认用户，在授权页展示客户端和所申请的权限。用户批准后，ChatGPT 可为该用户取得、刷新和撤销 OAuth 凭证。
- 让 OAuth 访问令牌与现有个人 API Token 都进入当前 MCP 的用户身份、工具权限和限流检查。默认只申请只读工具权限，部署者可按用途开放更多权限，授权页逐项展示。
- 提供启用开关、客户端注册和 HTTPS 部署说明，并验证 ChatGPT 添加插件、发现工具以及读取当前账号自选股的完整路径。

## Capabilities

### New Capabilities

- `mcp-oauth` — OAuth 发现、客户端注册、账号授权、访问令牌生命周期和部署启用条件。

### Modified Capabilities

- `mcp-access` — 每次请求可用两种 Bearer 凭证建立 OpenStock 用户身份，并对两种凭证统一执行工具权限与用户限流。

## Impact

- 涉及 `app/api/mcp/route.ts`、`lib/mcp/`、Better Auth 配置及路由、OpenStock 登录续接和授权页面、MongoDB OAuth 集合、部署配置与 MCP 接入文档。
- OAuth 复用 Better Auth 的授权服务器扩展和 OpenStock 的现有用户库。公网 HTTPS 是启用条件，MongoDB 记录用于跨实例保存授权状态。
- `mcp-access` 的基线规格目前位于已完成的 `add-mcp-server` 变更。归档本变更的增量前，需先将该基线归并到主规格。
