# 标注评测与表关系

开发者中心的「标注评测」显示三类证据。不同面板使用不同样本，不能横向换算。

1. 姓名边界。原始 CSV 按单元格精确去重得到 1,607 篇。按规范化后去除空白、标点、数字的文本分组，固定散列划分训练、验证、留出集（1,155 / 151 / 301 篇）。用角色后匿名姓名和排除短语生成弱标签。12 维逻辑回归训练 320 轮，按验证交叉熵选择权重。留出集 1,494 个候选区间中命中 179、误报 0、漏报 12。标签与特征共享字形线索，F1 仅反映规则一致性，不能推算真实姓名识别准确率。运行时只辅助识别角色冒号后换行的匿名姓名。
2. 图层产出。151 篇验证文书只在本地运行。完成、非空、条目数分别表示成功处理、有结果和总产出，不能证明内容正确。
3. 模式对照。四版智能体各用同一组 8 篇原创短文跑本地、混合、纯模型各一次。按人名起点和词面、身份有向端点、裁判标签和整句评分。短文参与过调优，远程输出有随机性，结果仅适合回归排查。耗时排除 HanLP 预处理，包含远程等待。真实语料各图层仍需独立人工标注和复核。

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
