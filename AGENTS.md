# DSH Prism

这是 DeepSeek Harness 的 Web 插件。`src/index.mts` 注册服务端路由，`src/client.cts` 接入宿主 React 和槽位。外观与资料在 `src/settings/`，会话索引和图表在 `src/usage/`。

## 修改边界

- 安装身份、ModuleLoader ID 与主题所有者一致。保留 `/api/horizon.*`、`horizon.usage`、`horizon.theme`、`data/auralis/` 和 `auralis.*` 兼容接口。
- 沿用 Connection 默认鉴权。安装不修改宿主功能；手动切换只写选中的白名单项。不要缓存个人资料、上传图或回显原始异常。鉴权失效时清空旧快照。
- 过期响应不能覆盖新偏好。换头像不改昵称和签名；新壁纸提交前旧版本仍应可用。
- 按模型调用尝试计数，重试和恢复须有同会话、同轮步的证据。推理已包含在输出中；缺测不补零，筛选不改变总览分母。
- 只读到观察游标，排除继承调用并释放观察。增量合并要与同版本全量一致，不能按毫秒去重。覆盖会话重开、删除、恢复和历史更正。

## 验证

- `npm run check` 执行构建、两套严格类型检查和回归。用 `npm pack` 核对 `package.json` 的 `files`，从包外验证服务端和浏览器入口。不要手改 `dist/`。
- 用独立 profile、合成数据和隔离缓存，在浏览器验收深浅色与窄屏。未经授权不读真实会话、不改已安装插件、不发布。
