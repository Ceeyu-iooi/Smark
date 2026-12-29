# JavaScript 智能体使用与维护

活动实现为 agent/，Node.js 24 原生 ESM，无第三方运行依赖。Java/Spring Boot 通过受控 NDJSON 子进程调用 agent/bridge.mjs。旧 Python 交付仅在 [0.1.1 历史标签](https://github.com/Ceeyu-iooi/Smark/tree/0.1.1) 保留，当前源码、工具和测试不需要 Python。

## 在网页使用

顶部「设置」→侧边「模型供应商」。左侧选择 DeepSeek、阿里云百炼或新增自定义 OpenAI 兼容供应商，右侧维护地址、模型、密钥及参数。状态只表示本机是否已配置密钥，不代表已连接或余额。保存后密钥不回显；留空保留，配置只写入被忽略的 profile/runtime/model-providers.json。

选择文本和任务后生成自动候选，成功层可检查并显式保存。失败不会自动重试、切换供应商或覆盖人工快照；显式重试保留成功层及旧尝试。中断后无法确认外部是否已计费，应先核对供应商记录。

## 本地实体候选

工作台在命名实体、关系或事件需要推理时，先通过 Java 21 运行 [HanLP](https://github.com/hankcs/HanLP) 的 Maven 包 `com.hankcs:hanlp:portable-1.8.6`。它使用随包提供的词典和统计模型，不启动外部服务。更新已有安装时，等待任务结束，按项目启动文档停止后端，重新构建后再启动。单独替换前端或 Node 文件不能启用 Java 分析。依赖随 Maven 构建下载，运行时无需连接 HanLP 服务。

候选没有自动通过审核的权限。模型可以忽略误报、纠正类型、补充遗漏。工作台分别显示本地分析或内存复用、提供的候选条数、模型请求及输入缓存。提供条数指发往模型的独立分块候选总量，与最终实体数不同。推理仍须确认有权外发原文，使用已经选定的供应商。Java 进程最多缓存 64 份文本摘要对应的位置和类别，重启后清空。HanLP 不可用时工作台提示降级，保留原文模式且不额外重试。直接执行 Node CLI 时没有 Java 预处理。

评估时在同一批经授权、人工复核并按文本去重的样本上，固定模型参数、分块和任务组合，分开记录首次与复用耗时、输入输出 token、各层成功率。实体按位置与类别同时匹配计算精确率、召回率和 F1，关系还需核对主客体方向，事件核对每个角色。候选会增加输入长度，节省幅度要结合实际用量测定。

## 独立调用

每份任务默认最多并行处理 2 个独立块。可在启动服务前设置进程环境变量 `SEMANOTE_CHUNK_CONCURRENCY` 为 1 至 4，设为 1 可串行执行。此上限按任务计算，同时执行多份任务时应一并考虑后端工作线程数和供应商限制。收到限流或鉴权失败后，本次任务不再发出新的模型请求，已开始的调用仍会收尾。重试前检查设置与已计费用量。

输入缓存率按供应商报告的缓存输入量除以总输入量计算。没有远程请求时不显示这个比率，供应商未报告时显示未知。本地复用按原文块与待推理图层的组合计数，同一块里只有一层命中时，其他层仍可能调用模型。对比成本需同时查看远程次数、输入和输出用量。

请求 JSON 含 requestId、revisionId、text 和 tasks，格式见 [标注契约](annotation-contract.md)。CLI 从同一供应商注册表读取配置，凭据不进入命令行。

~~~powershell
node agent/cli.mjs --input examples/annotation-request.json --output profile/result.json --provider aliyun --consent
node agent/cli.mjs --input examples/annotation-request.json --output profile/retry-result.json --previous profile/result.json --provider aliyun --consent
node examples/call-agent.mjs
~~~

--consent 表示调用者已获准把这份输入发送给所选服务；该参数本身不授予真实语料外发权限。仅本地 paragraphs 任务无需供应商或远程同意。输出已存在时拒绝覆盖。库入口为 annotate(request, config, {previousResponse, onProgress}) 和 manual(envelope)。

## 调度、缓存与成本

每个最多 650 码点的无损块将所选远程任务合并推理，段落由本地生成。有效成功层按供应商、地址、凭据摘要、模型、参数、提示词及文本隔离缓存。损坏缓存按未命中处理；词性重试携带已保留分词；跨块关键词合并排名。缓存命中不调用模型，返回新的候选身份。

自动情感、意图、语义必须覆盖全部非空白原文；实体支持按出现语境定位。格式、原文切片和依赖均由本地检查，仍需人工审阅语义。模型输出中的空白词项只视为排版，原文空格、CRLF 和 emoji 均保留。

日志只记录任务、供应商/模型声明、请求次数、耗时和实际 usage；缺失 token/缓存用量保持未知，不填零。页面筛选和图表只汇总已知值。不硬编码价格，不把 token 数当账单金额。

## 验证与恢复

~~~powershell
node --test agent/*.test.js frontend/tests/*.test.js tools/tests/*.test.mjs
node tools/evaluate-agent.mjs --replay --all
# 仅已获授权的原创合成样本，实际发送到本机已配置的百炼
node tools/evaluate-agent.mjs --remote --round 1 --run explicit-check
node tools/sync-workflow.mjs --check
node tools/verify-initialization.mjs --audit-data --expect-git
~~~

十组合成样本见 examples/evaluation-cases.json，回执与原始回包仅存 profile/verification/immersive。离线回放不算真实请求。CSV 没有金标准；结构通过、原文覆盖和缓存命中均不能外推为准确率或 F1。既有 DeepSeek 样本授权不扩展到百炼。

Archify 图可直接离线打开；重新生成见 [设计入口](design/README.md) 和 tools/generate-architecture.mjs。智能体本身无需安装依赖。恢复前检查 Git 状态，历史实现通过标签查看，不移动标签或硬重置。
