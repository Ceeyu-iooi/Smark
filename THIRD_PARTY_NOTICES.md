# 第三方来源与许可

Semanote 的原创代码采用根目录 MIT 许可。下列移植部分保留各自许可；根 MIT 不重新许可这些部分。

## Papilot

- 来源：[PapilotAI/papilot](https://github.com/PapilotAI/papilot/tree/8a4c12f8b7636bfc905cb753c7210c748db92dec)，固定提交 `8a4c12f8b7636bfc905cb753c7210c748db92dec`。
- Copyright (c) 2026 Cui Chen，MIT；完整许可：[docs/licenses/papilot/LICENSE](docs/licenses/papilot/LICENSE)。
- `src/web/theme.css` 复制进入 `docs/design/tokens.css`，原主题变量与深色块保留，后接 Semanote 语义别名。
- `src/web/style.css` 的按钮、侧栏与任务行样式摘入 `frontend/src/styles/papilot/shell.css`；`library-panel.css` 复制到同名样式文件。
- `main.tsx` 侧栏、`library-panel.tsx` 的行与详情结构、`settings.tsx/settings.css` 的分类和属性面板移植到 Vue：`TopNavigation.vue`、`TextLibrary.vue`、App 设置区与 `papilot-workspace.css`。React hooks 转为 Vue 状态，论文/PDF/桌面接口转为现有文本和 Web 接口；未迁入 Electron、论文编辑和代理运行时。
- 所有 Vue 移植和宿主覆盖的原始来源、改动边界见 [移植映射](docs/design/papilot-port.md)。本项目未使用 Papilot 名称与标识冒充自身品牌。

## Lingxi-Workspace

- 来源：[Ceeyu-iooi/Lingxi-Workspace](https://github.com/Ceeyu-iooi/Lingxi-Workspace/tree/fdcaa1198fe06b597252d456da8fc3a83864cc95)，固定提交 `fdcaa1198fe06b597252d456da8fc3a83864cc95`。用户声明拥有该项目并授权本次移植。
- Copyright (c) 2026 Personal Workbench Skills contributors，CC BY-NC 4.0；完整许可：[docs/licenses/lingxi/LICENSE](docs/licenses/lingxi/LICENSE)。本次按该许可保留署名和非商业范围，没有将其改编部分宣称为 MIT。
- `frontend/compat/usage-charts.ts` 移植为 `frontend/src/charts/lingxi/usage-charts.js`；移除 TypeScript 导入，改用本地 `chart-scale.js` 和转义/提示定位适配器。曲线、面积、柱图、环图、热力交互算法沿用上游。
- `src/shared/chart-scale.ts` 转成无类型 JavaScript；图表专用 CSS 摘自 `usage-v23.css`、`usage-v24.css`、`usage-stable.css`、`frontend/app/usage-dashboard.css`。`LingxiChart.vue` 提供生命周期、数据整形、主题和三维控制器接入。
- 上游 `static/vendor/token-monitor/activity-skyline3d.js` 原样保留。其 MIT 许可和 Copyright (c) 2026 Javis 见 [token-monitor-LICENSE](docs/licenses/lingxi/token-monitor-LICENSE)。
- 以前的 Vue SVG 图表是独立实现；本轮主统计、总览和模型用量改为直接使用上游控制器，未使用的旧图表组件与辅助实现已移除。标注关系/事件图仍保留原业务组件。

## 工作台交互组件

表格使用 TanStack Table 的 Vue 适配器，日期选择器在 Vue 中复用 React Day Picker 的日期区间工具。示例轮播、统计数字和浮层分别使用 Embla Carousel Vue、Number Flow Vue 和 Floating UI DOM。消息通知使用 Sonner 的 Vue 移植版 vue-sonner。版本、作者及许可见[工作台依赖清单](docs/licenses/workbench.txt)。

## 其他运行依赖与素材

Vue 3、Bootstrap 5 沿用其 MIT 许可，许可位于依赖目录并随构建同步到 `frontend/dist/licenses/`。项目图标沿用既有 SVG 图标组件；没有引入字体文件。原项目 Logo 保留原来源，不生成替代标识。

设计复核使用了 Damir Sokolovsky 的 [Unslop](https://heydamir.design/unslop) 工作方法（CC BY 4.0），未复制其插图或示例站点源码。

## PDF.js

[pdfjs-dist](https://github.com/mozilla/pdf.js) 6.5.438 © Mozilla Foundation and contributors, [Apache-2.0](https://github.com/mozilla/pdf.js/blob/master/LICENSE). The browser loads the parser and worker on demand for PDF text extraction.

## BGE-small-zh-v1.5

The optional local keyword ranker uses BAAI's BGE-small-zh-v1.5 under the
[MIT license](https://huggingface.co/BAAI/bge-small-zh-v1.5). The build pins
the upstream revision and verifies every model and tokenizer file. The
runtime reads only local files.

## 开发者中心

[Apache ECharts](https://github.com/apache/echarts)（Apache-2.0）和 [zrender](https://github.com/ecomfe/zrender)（BSD-3-Clause）的许可与声明见 [charts.txt](frontend/public/licenses/charts.txt)。[drawDB](https://github.com/drawdb-io/drawdb)（AGPL-3.0）以独立网页载入，版本 a72a92dfa6bf6d0a732d05a3d70eeb83fb19b7ef。开发者中心的 drawDB 菜单提供上游归档、许可证、结构输入、入口和构建脚本。入口及构建脚本按 AGPL-3.0 提供。

## 工作区插画与模型

更新日志插画按版本内容生成，随前端静态分发。新粗野主义主题的 bean.bin 来自用户提供的奶豆三维素材，仅包含简化的身体网格，面部和流光由 Three.js 渲染。关键词云的轮廓依据用户提供的参考图绘制。原始素材包未纳入仓库。
