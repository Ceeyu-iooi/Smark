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

导入 CSV、TXT、Markdown、DOCX 或带文字层的 PDF，在原文上标注，也可以逐条校对模型候选。实体、关系和事件都能定位回对应的文本。总览按星期和小时显示活跃分布，已标注覆盖同时计入已保存和当前修订中尚未保存的有效标注。

团队共用文本库。**已标注**包括已保存的快照和待保存的有效候选。**待标注**的文本还没有这两种结果，可能已经有人负责。

- 「我的任务」只列出分配给自己的文本。没有人负责时，首次产生有效标注的成员自动成为标注员。升级时按可追溯的作者补齐历史归属，保留已有分工。
- 管理员点「分配文本」进入文本库的「待分配」。这里只列出没有标注、也没有分配记录的文本。验收员默认选用 admin，不能自己验收。
- 团队进度分别显示分配和标注状态。标注员保存后可批量提交，验收始终对应提交时的快照。

- **标注**　点「＋」划选文字，或在已有标注上改签。保存后点「对比」查看标签和 JSON 差异。
- **对话**　从灵动球打开助手，同一篇文本可以分话题讨论。可停止回答、重试或查看用量。输入「导出标注 JSON」「查看事件关系图」或「查看语义标注」可在本地读取已有结果。助手按图层、原词和位置列出新旧标签。点「保存修正结果」会一并保存其他图层的当前改动。
- **用量**　按日期查看模型输入、输出和缓存。只有供应商同时上报有效输入量和命中量的记录才计入缓存率，本地复用单列。
- **隐私**　发送会将原文、标注和相关问答交给所选供应商并使用模型额度。仅发送有权分享的内容。
- **工作区**　拖动侧栏边缘调整宽度，双击还原。可在个人设置上传头像或退出登录。文本进入回收站后终止对应任务；彻底删除不可恢复。

[升级兼容说明](docs/brand-compatibility.md)

## 标注能力

<picture>
  <source media="(max-width: 640px)" srcset="assets/readme/layers-compact.svg">
  <img width="100%" src="assets/readme/layers.svg" alt="十一层标注包括分词、词性、关键词、命名实体、分段、语义、关系、事件、情感、意图和错误。">
</picture>

![读书会示例，右侧的时间、人名、地点和机构标签对应正文中的高亮片段](assets/readme/annotation-demo.png?v=3f977996e3)

支持 19 类命名实体和 10 组关系。统计页用桑基图展示词性、圆环图展示实体构成，并对有命名实体的已保存文本逐篇对比；关键词以彩色词云呈现品牌轮廓。点开事件查看时间、地点、参与者、起因、经过和结果，缺失信息显示为「未标明」。

拖动灵动球到原文，或从任务进度打开对话助手。输入「查看词性」即可查看当前标注，「我的任务有哪些」可按需读取本人待办。核查结果按原词和新旧标签逐行对照，点击保存才写入快照。

### 裁判文书

分别标记诉讼角色、当事人主张、法院认定和裁判结果。点选关系或事件即可核对原文。同名不等于同一人，判决不代表已履行。该功能仅供人工校对，不作法律判断。[示例与模型边界](docs/judgment-annotation-evaluation.md)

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

**首次标注**　新建文本，选中词语，添加标签并保存。使用自动标注前，在「设置 → 模型 API」配置接口、模型和密钥。

**逐层核对**　展开图层，点按彩色标签切换可见性，也可全选或全不选。悬停标注，在浮窗中修改类别。用工具栏撤销或重做，确认后保存。段落图标切换分段阅读。

**查看结构化结果**　在表头筛选图层和类别，双击一行或聚焦后按 Enter 定位条目。切换 Tree 展开层级，在 Code 中折叠和编辑 JSON。下载副本不会修改快照。

**核对与导出**　点灵动球查看处理进度，在「关系与事件」核对节点和证据。点「保存 → 导出为」，将快照导出为 Markdown、JSON 或 TXT。

## 架构与设计

[协作改版方案与交互演示](docs/collaboration-plan.html) · 下载后在浏览器中打开，可模拟保存、提交、退回与验收。线上任务规则仍以[协作契约](docs/collaboration-contract.md)为准。

[![浏览器经 OpenResty 访问 Spring Boot，服务读写 MySQL，通过队列调用 Node.js 智能体。GitHub Actions 负责部署。](assets/readme/architecture.svg)](docs/diagrams/system-architecture.html)

Spring Boot 调度任务，Node.js 智能体分块处理并校验原文位置，MySQL 保存修订和快照。

[系统架构原图](docs/diagrams/system-architecture.html) · [设计规范](docs/design/README.md) · [标注格式](docs/annotation-contract.md) · [Web 接口](docs/web-contract.md) · [协作规则](docs/collaboration-contract.md)

开发者中心提供 [标注评测](https://smark.ceeyuiooi.com/developer?view=metrics) 和 [MySQL 表关系](https://smark.ceeyuiooi.com/developer?view=erd)。评测页新增金额候选的 120 轮弱监督训练曲线、240 篇本地分组抽样和两轮脱敏短句对照。各层的返回数量与格式校验结果不能代替人工准确率。MySQL 页面内置 drawDB 编辑器，可在本地副本里修改字段、调整关系。编辑不会写入业务数据库。[评测方法与复现](docs/field-evaluation.md)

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

<a href="https://github.com/Ceeyu-iooi"><img src="https://avatars.githubusercontent.com/u/203427495?s=96" alt="Ceeyu-iooi" width="48" height="48"></a>
<a href="https://github.com/husterout"><img src="https://avatars.githubusercontent.com/u/184135678?s=96" alt="husterout" width="48" height="48"></a>

[查看全部贡献者](https://github.com/Ceeyu-iooi/Smark/graphs/contributors)

## 致谢

工作台移植了 [Papilot](https://github.com/PapilotAI/papilot) 的界面组件，交互图表来自 [Lingxi-Workspace](https://github.com/Ceeyu-iooi/Lingxi-Workspace)。[第三方声明](THIRD_PARTY_NOTICES.md) · [技能与工具](skill/README.md)

## 许可证

原创代码采用 [MIT 许可证](LICENSE)。第三方组件和素材沿用[各自的许可](docs/licenses)。
