# 本轮公开配图核验

2026-12-10 对实际保存的 `assets/readme/archify-system.png` 逐图视觉核验：它来自本次系统 Archify HTML，展示浏览器、HTTPS 入口、Spring Boot、任务队列、MySQL、Node 智能体、供应商及 GitHub Actions；标签、连线与服务器边界可读。没有真实语料、账号、凭据、日志或用户标注。

固定 SHA-256：`8cffe2b03b5aa7364f58152b3205a110430b3976f413a72940be1029d27e3be7`。核验对象就是纳入既有公开白名单的同一 PNG 文件，不以 DOM 检查或另一次截图替代。

本轮业务界面截图仅在 `profile/verification/final-ui` 保存，不纳入公开截图白名单。Logo 的生成来源见 [记录](logo.md)。


## 2026-12-11 · Papilot 工作台配图

已逐张打开并核验实际保存的 assets/readme/dashboard.png 与 assets/readme/annotation-demo.png，随后固定摘要。两图来自本轮真实 Vue＋Spring Boot＋隔离 MySQL；仅含原创合成读书会文本、人工标注和合成 CSV 文本，无真实语料、凭据、日志或真实用户身份。截图采用减少动效偏好，数字与图表已进入实际终态。

- dashboard.png：6beada6eb2edc5e3a721c4e5f11f4ace83b59b5ac024c0fa59972c22e9b2cfdf
- annotation-demo.png：9dced0d05a5bcbf73444a9effc74cd8e8754fc536b4d1dc51bc53415b72547c5

这两个同一文件沿用已有逐文件公开白名单；不把另一份截图或 DOM 检查当作本文件的视觉核验。

## 2026-12-13 · 导航与标注索引

隔离库使用原创合成文本和演示管理员。逐张查看实际 PNG 并核对复制前后 SHA-256，无真实语料、个人账号、密钥或调用明细。

- dashboard.png 展示顶部进度入口、最近文本和实体分布。摘要 9264d6009db677b17f0150a5b83b3d96b979baab0fea1d0d7c034204e6beef86
- annotation-demo.png 展示星桥读书会、实体高亮和四类勾选标签。摘要 e1d1a5f6c8fc4f26f7ece0ea7134fe40ca340c8a143d6e7ae52a3725ba307cd5

## 0.1.3 仓库首页

基于 c76bf6f 中的合成示例截图，以透明画布添加圆角和投影。逐张检查最终 PNG，首页和读书会示例均未出现真实语料、个人资料或凭据。SHA-256 如下。

- dashboard.png 8aef5ae71295025d98dd04b376da917190a073ca0fc4a2802ae23ed751ef6de9
- annotation-demo.png 8b2d7877253e540ed044f2374564acae33c3ddf1ce707f82f6dbe8e0bb6155da


## 2026-12-18 · Smark 441 标志与工作台

在 Chromium 中运行真实 Vue 构建，接口使用原创合成示例；未连接生产或真实数据库。两份待发布 PNG 逐一打开核对并固定摘要，仅添加透明留白、圆角和投影，不改变截图内的界面内容。

- dashboard.png：`e565db8146ad7638f1265eb168b5725be8ccac1676e2e5b92420ba646ca45254`
- annotation-demo.png：`3f977996e3d59a8833c6370b8d21acba48661af144940104578af814c2906129`


## 2026-12-28 · 团队自动认领与标注统计

总览截图来自真实 Vue、Spring Boot 与独立 MySQL 的合成验收数据；仅添加透明圆角和投影，不修改界面。人工逐图检查无真实用户信息、凭据及业务原文。

- dashboard.png：`6a323246bed784b2ed49d312aa60d5cb9fbe7f5104ee9e580ef67b1b2916fbe9`

## 2026-12-29 · 线上标注工作台

线上工作台使用原创演示文本《城市观察笔记 · 江畔的春天》，仅用本地 NLP 标注。收起最近文本列表后抓图，外框添加圆角和投影。逐图核验最终文件，画面不含其他文档、登录信息或凭据。

- annotation-demo.png SHA-256 a0dd834033d141ae7d5c06e5d610a29b27675cd9dc0f3f3dc14cc0fa70a9204c
- contributors.svg 使用 GitHub 公开头像，按提交关联的账号去重。SHA-256 44fae5d24a84efb32ee7def3b017ca7260c91605727d1ad3d4927eb9fea7ce76
