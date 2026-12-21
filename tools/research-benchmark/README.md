# 标注对照运行器

在同一组文本上运行 11 层标注及生产契约校验。本地、混合模式调用生产代码 LocalMentions.java 的 HanLP 1.8.6，不模拟服务器 UIE，不写入业务库。延迟包含每篇 HanLP 和 Node 标注时间，不含 Web 接口、数据库和页面时间。

需要 Node 24、JDK 21 及项目已有 Maven 依赖（HanLP、Jackson 2.x）。非默认目录用 SMARK_MAVEN_REPO 或给出生产依赖的 SMARK_BENCH_JAVA_CP。以下命令在仓库根目录运行：

```sh
node --test tools/research-benchmark/metrics.test.mjs agent/wrappedPartyField.test.js
node tools/research-benchmark/run.mjs --out profile/research/synthetic-local.json
node tools/research-benchmark/run.mjs --corpus profile/data/train.csv --limit 24 --out profile/research/corpus-local.json
```

**远程默认关闭。** 以下命令仅对仓库内置的 8 篇原创短文调用官方 DeepSeek，会产生用量。通过 SEMANOTE_RUNTIME_ROOT 读取应用已有的 deepseek 供应商配置，不自动使用其他供应商，不开启自动修复、不复用模型缓存。认证失败、限流、不可用或耗尽调用预算将停止，不把未运行当作零分。

```sh
node tools/research-benchmark/run.mjs --remote-synthetic --app-profile --max-calls 20 --out profile/research/synthetic-all.json
```

**读数方式。** 运行完成率不等于准确率。本地缺乏证据单记弃答，不为图谱造边。仅在预先声明完整期望的原创样例层计算严格匹配 micro P/R/F1：实体类型及区间、关系类型和有向主客体区间、事件类型及证据区间（不评事件角色）。未答且有阳性金标仍计漏报，零分母显示不可计算。这些工程探针不代表真实语料准确率；事件只有一个阳性，不能据此给供应商排名。

**边界与版本。** 受限 CSV 不可与远程开关共用。开发集按去重文书键排序、排除跨区模板近重复，只输出汇总，不含文书指纹、文本、预测样本或 API 密钥。开发者中心的三路合成对照来自适配器 2.15.0；修复跨行当事人字段后的本地开发集来自 2.15.1。两组独立，不构成前后质量提升证明。
