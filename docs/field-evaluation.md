# 标注评测与表关系

开发者中心的「标注评测」分组显示评测证据。不同面板使用不同样本，不能横向换算。

1. 姓名边界。原始 CSV 按单元格精确去重得到 1,607 篇。按规范化后去除空白、标点、数字的文本分组，固定散列划分训练、验证、留出集（1,155 / 151 / 301 篇）。用角色后匿名姓名和排除短语生成弱标签。12 维逻辑回归训练 320 轮，按验证交叉熵选择权重。留出集 1,494 个候选区间中命中 179、误报 0、漏报 12。标签与特征共享字形线索，F1 仅反映规则一致性，不能推算真实姓名识别准确率。运行时只辅助识别角色冒号后换行的匿名姓名。
2. 图层产出。151 篇验证文书只在本地运行。完成、非空、条目数分别表示成功处理、有结果和总产出，不能证明内容正确。
3. 模式对照。四版智能体各用同一组 8 篇原创短文跑本地、混合、纯模型各一次。按人名起点和词面、身份有向端点、裁判标签和整句评分。短文参与过调优，远程输出有随机性，结果仅适合回归排查。耗时排除 HanLP 预处理，包含远程等待。真实语料各图层仍需独立人工标注和复核。

## 两份语料的对照

本轮从原始 CSV 单元格和 JSON 每行的 fact 字段重新读取，跨来源按原文去重。CSV 的 15,306 次出现保留 1,607 篇，JSON 的 1,710,856 条记录保留 1,654,223 篇。对 NFKC 规范化并去除空白、标点、数字的文本取 SHA-256 首字节模 10，0–6 训练，7 验证，8–9 测试。分组方法与上面的姓名实验不同。

|来源|训练篇数|验证篇数|测试篇数|测试集弱标签 F1|
|---|---:|---:|---:|---:|
|CSV|1,126|157|324|62.5%|
|JSON|1,170,171|160,837|323,215|71.4%|

训练目标是数字候选后是否出现元或万、亿加元。五项特征只看数字形态及前文。全量训练计数用于逻辑回归的 120 轮梯度更新，按两个验证集的平均 F1 选择阈值 0.09。调参前查看过默认阈值下的测试结果，因此这些数据不作独立盲测。运行时仍要求币种或单位等证据。大写金额、地址合并和角色分段采用显式规则。没有更新 HanLP 或云端大模型的基础权重。

每个来源的每组按原始顺序抽取 40 篇一万码点以内的去重文本，本地执行十一层标注。样本共 240 篇。通过数包括合法空结果，非空数要求至少一项。JSON 测试组的关系层只有 2 篇通过，事件层 12 篇通过。没有足够证据时保留未完成状态。顺序抽样不能代表总体表现。

短句对照从各组各取两条含金额的脱敏片段，共 12 条。仅保留指定词汇，替换称谓与金额。相同短句参与前后两轮，百炼 DeepSeek V4.1 Flash 的目标金额覆盖由 9/12 变为 11/12，本地均为 12/12。百炼关系层通过数从 7 降至 6，事件层从 4 增至 5。格式校验与目标位置覆盖均不能推断语义正确率。没有人工答案，也未对十一层逐一开展全量监督训练。

### 复查本轮

- 在仓库根目录运行 `node tools/field/dual.mjs` 后运行 `node tools/field/fit-dual.mjs`，重建聚合计数、金额权重与曲线。
- 使用已有 HanLP 依赖运行 `node tools/field/local-splits.mjs` 生成本地对照。`node tools/field/summarize.mjs` 仅读取已保存的两轮计数并生成公开汇总。
- `probe.mjs` 只用于另行授权的付费对照，默认禁用。前后两轮对应不同提示及规则版本，参数只选择记录名，不能切换模型版本。

## 复现

在仓库根目录使用 Node、JDK 与项目 Maven 依赖缓存。所有中间文件留在忽略目录。先运行 `node tools/field/prepare.mjs`，再用标准输入把 numeric.json 传给训练器。例如在 Bash 中运行：

```sh
node tools/field/learn.mjs < profile/fieldwork/numeric.json
node tools/field/coverage.mjs
node tools/field/compare.mjs
```

训练器输出 weights 和 metrics，分别对应 agent/partyWeights.js 与 frontend/src/field/boundaries.json。coverage 会刷新覆盖数据。compare 默认只运行本地模式。显式加 `--synthetic` 将使用本地配置的 DeepSeek，对原创样例发出最多 16 次计费请求。每版报告独立保存，运行前确认同版本文件不存在。comparison.json 按版本排列三路报告。

## MySQL 表关系

从项目 schema.sql 的 CREATE TABLE 语句生成图，不读取数据库记录。按字段搜索，点外键切换到相关表。下载的 JSON 可在 [drawDB](https://www.drawdb.app/) 中继续排版。运行时另建的索引不在图内。

```sh
git clone https://github.com/drawdb-io/drawdb.git profile/fieldwork/drawdb
git -C profile/fieldwork/drawdb checkout a72a92dfa6bf6d0a732d05a3d70eeb83fb19b7ef
npm ci --prefix profile/fieldwork/drawdb --ignore-scripts
npm install --prefix profile/fieldwork esbuild
node tools/field/import-ddl.cjs
```
