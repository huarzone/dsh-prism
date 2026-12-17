<div align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/beacon.png">
    <img src="docs/beacon.gif" width="520" alt="DSH Prism · 湖畔灯塔">
  </picture>
  <h1>DSH Prism</h1>
</div>

![电脑上查看用量趋势，手机上调整外观](docs/showcase.webp)

<sub>截图来自独立的演示环境，项目、会话、模型、服务商和用量均为虚构示例。</sub>

## 功能介绍

- 📊 **[用量统计](docs/models.webp)**：按模型、服务商和会话查看 Token 用量，找出消耗最多的对话。
- ⏱️ **[速度对比](docs/diagnostics.webp)**：比较不同模型的首字延迟和输出速度，分清是等得久，还是生成得慢。
- 🔍 **请求明细**：按会话或错误码搜索，筛选失败和重试记录，查看每次请求的耗时和结果。
- 📅 **活动日历**：用热力图查看不同时段的 Token 用量和请求成功率。
- 🎨 **外观定制**：内置 9 张壁纸和 [24 个头像](docs/avatars.webp)，支持上传自己的图片，也能调整毛玻璃效果和面板间距。

## 安装

支持 DSH `0.2.x`（从 `0.2.1-rc.5` 起）和 `0.3.x`（从 `0.3.0-rc.2` 起）。同一版本线内更新 DSH，无需逐个版本调整插件声明。

### 📦 直接下载（推荐）

[下载最新版 dsh-prism.tgz](https://github.com/huarzone/dsh-prism/releases/latest/download/dsh-prism.tgz) · [历史版本](https://github.com/huarzone/dsh-prism/releases)

把安装包放到运行 DSH 的机器上，在 **插件 → 添加插件** 中填入文件的绝对路径，无需解压。

### 🤖 让 DSH 安装

在 DSH **标准模式**下发送：

> 帮我从 GitHub 仓库 `huarzone/dsh-prism` 的最新 Release 下载 `dsh-prism.tgz`，在当前 DSH 配置中安装并启用。

### 🛠️ 从源码手动安装

先装好 **DeepSeek Harness（DSH）**，确认终端能运行 `dsh`、`npm` 和 `pnpm`。Node.js 需同时满足 [Prism](package.json) 和所用 DSH 版本的要求。

下载并解压源码，在项目目录运行：

```sh
npm ci
npm pack
dsh plugin --profile web add ./dsh-prism-0.2.10.tgz
```

## 许可

代码采用 [MIT 许可](LICENSE)。
