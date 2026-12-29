<div align="center">
  <img src="frontend/src/assets/smark-logo.png" width="100" height="100" alt="Smark 标识">
  <h1>Smark</h1>
  <p>中文文本标注工作台 · 协作标注，核对原文，导出 JSON 或 CSV</p>
  <a href="https://github.com/Ceeyu-iooi/Smark/releases/latest"><img src="https://img.shields.io/badge/release-0.1.3.1-087970?style=flat-square" alt="发布版本 0.1.3.1"></a>
  <img src="https://img.shields.io/badge/local-Windows_x64-314761?style=flat-square" alt="本机运行 Windows x64">
  <img src="https://img.shields.io/badge/server-Docker_Compose-3675ad?style=flat-square" alt="服务器部署 Docker Compose">
  <img src="https://img.shields.io/badge/stack-Vue_·_Spring_Boot_·_MySQL-087970?style=flat-square" alt="Vue、Spring Boot 和 MySQL">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4a586c?style=flat-square" alt="MIT 许可证"></a>
  <p>
    <a href="https://smark.ceeyuiooi.com">打开工作台</a>　<a href="#开始使用">开始使用</a>　<a href="#标注能力">标注能力</a>　<a href="#架构与设计">系统架构</a>　<a href="CHANGELOG.md">更新记录</a>
  </p>
</div>

![工作台首页，查看文本总数、待保存数量和实体分布](assets/readme/dashboard.png?v=6a323246be)

## 简介

Smark 是一个中文文本标注系统，支持自动标注、人工校对、团队协作和结构化导出。

## 标注能力

<picture>
  <source media="(max-width: 640px)" srcset="assets/readme/layers-compact.svg">
  <img width="100%" src="assets/readme/layers.svg" alt="十一层标注包括分词、词性、关键词、命名实体、分段、语义、关系、事件、情感、意图和错误。">
</picture>

![在工作台核对城市观察笔记中的人名、地点和时间](assets/readme/annotation-demo.png?v=a0dd834033)

## 开始使用

<a href="https://smark.ceeyuiooi.com"><picture><source media="(max-width: 640px)" srcset="assets/readme/online-compact.svg"><img src="assets/readme/online.svg" width="94%" alt="在线体验：在浏览器打开 Smark 工作台"></picture></a>

<details>
<summary><picture><source media="(max-width: 640px)" srcset="assets/readme/local-compact.svg"><img src="assets/readme/local.svg" width="94%" align="middle" alt="本机启动 · Windows x64 · 安装与更新"></picture></summary>

安装 Git、JDK 21 和 Node.js 24 后，打开 PowerShell。

~~~powershell
git clone https://github.com/Ceeyu-iooi/Smark.git
cd Smark
node tools/setup.mjs
.\start.bat
~~~

首次启动后，在同一目录的交互终端执行 `node tools/local-web.mjs accounts`，查看本机随机生成的管理员 admin 和成员 member 初始密码。执行 `node tools/local-web.mjs demo` 可加入一篇原创示例。详见[课程交付与空库复现](docs/local-delivery.md)。

下次直接双击 [start.bat](start.bat)。更新时，在项目根目录运行以下命令。

~~~powershell
git pull --ff-only
node tools/setup.mjs
~~~

[本机运行手册](docs/web-usage.md)

</details>

<details>
<summary><picture><source media="(max-width: 640px)" srcset="assets/readme/server-compact.svg"><img src="assets/readme/server.svg" width="94%" align="middle" alt="服务器部署 · Linux · Docker Compose · HTTPS"></picture></summary>

按[服务器手册](docs/server-deployment.md)准备运行目录，在环境文件中设置数据库密码、初始管理员密码和 HTTPS 域名，再配置反向代理。

~~~bash
cd /opt/semanote/source
docker compose --env-file /opt/semanote/environment -f deploy/compose.yaml up -d --build
curl -fsS http://127.0.0.1:8090/api/v1/health
~~~

已有数据的实例请先备份，再按手册更新。

</details>

### 从原文到导出

| 步骤 | 操作 |
| :--- | :--- |
| 01　首次标注 | 新建或导入文本，选词加标签，或点击「自动标注」选择图层。 |
| 02　逐层核对 | 在右侧切换图层，在原文标签的浮窗中修改类别。 |
| 03　查看结果 | 双击表格行定位原文，切换到 JSON 查看结构化数据。 |
| 04　保存与导出 | 核对关系和事件，保存快照，在「导出为」中选择 JSON、Markdown 或 TXT。 |

## 架构与设计

[![浏览器经 OpenResty 访问 Spring Boot，服务读写 MySQL，通过队列调用 Node.js 智能体。GitHub Actions 负责部署。](assets/readme/architecture.svg)](docs/diagrams/system-architecture.html)

[系统架构原图](docs/diagrams/system-architecture.html) · [设计规范](docs/design/README.md) · [标注格式](docs/annotation-contract.md) · [Web 接口](docs/web-contract.md) · [协作规则](docs/collaboration-contract.md)

## 数据和隐私

- 原文和标注保存在当前实例的 MySQL 中。请勿提交含有密钥、缓存和备份的 `profile/` 目录。
- 使用远程模型时，服务端会把待标注文本发送给所选供应商。发送前请确认你有权分享这些内容。
- 公网工作台需使用管理员创建的账号登录，不开放自助注册。已登录成员可读写、导出或删除共享文本，并使用团队的模型配置；请勿存放敏感数据。公网部署须启用认证和 HTTPS。

## 常见问题

<picture>
  <source media="(max-width: 640px)" srcset="assets/readme/faq-compact.svg">
  <img width="100%" src="assets/readme/faq.svg" alt="无密钥可人工标注。悬停灵动球查看导入进度。调用失败请核对模型配置，导出前请保存快照。">
</picture>

## Contributors

[![Ceeyu-iooi、husterout、Harden-c、dot、Jiaxu-ioi、colwellruda-lab、codex](assets/readme/contributors.svg)](https://github.com/Ceeyu-iooi/Smark/graphs/contributors)

[查看全部贡献者](https://github.com/Ceeyu-iooi/Smark/graphs/contributors)

## 致谢

[Papilot](https://github.com/PapilotAI/papilot) · [Lingxi-Workspace](https://github.com/Ceeyu-iooi/Lingxi-Workspace) · [技能与工具](skill/README.md)

## 许可证

[MIT](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) · [第三方许可](docs/licenses)
