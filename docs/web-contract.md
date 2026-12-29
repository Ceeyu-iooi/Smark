# Web 系统实施与接口契约

## 团队进度与首次标注

`GET /api/v1/assignments/summary` 返回 `{assigned, completed, unassigned, unresolved, total, members}`。总数不含回收站，已完成指已验收的已分配文本；分母为零时无完成进度。成员数包含没有任务的活跃账号。待分配 unassigned 只计无标注且无任务记录的文本；unresolved 计已有标注却尚无可靠归属的文本。文本列表、选择与任务列表返回 annotationState（pending、candidate、saved），文本列表和选择接口同时返回布尔 assignable。`GET /api/v1/team` 同时返回服务端角色 `role`。`GET /api/v1/activity` 的事件附带布尔值 `autoClaim`；只有首次标注自动认领事件为 true，主动派发及后续流转始终为 false，内部事件备注不包含在活动流中。

自动认领随首份有效快照或当前修订的有效异步候选一起提交，不由客户端先行派发。查看、空结果及失败不会产生分配。默认验收员为不同于标注员的 admin（若不满足则选择其他活跃成员）；没有可选成员时，自动任务尚未提交的 `reviewerId` 可能为 null、`reviewerName` 为“待指定”；其余任务流转与权限见[协作契约](collaboration-contract.md)。


## 2026-12-21 失败层可以切换补跑方式

点击“重试失败层”可选仅本地 NLP、混合或仅第三方大模型，初始显示所点任务的方式。该选择只影响这次补跑，不修改新建任务的默认选项。补跑仍走 `POST /jobs/{id}/retry`，由服务端从父任务读取文本、修订、任务范围和已有回执；新请求不能替换这些输入。保留原任务的合格层、尝试历史和关联结果编号；新结果是候选，不自动保存。所点任务没有完整回执时，服务端最多回溯 32 条直接关联记录，只使用相同文档、修订、原始请求身份、文本及任务范围内最近的完整回执；成功层不重跑，当前补跑仍关联所点任务。打开补跑面板时只读核对范围；若仅剩原文分段，三种方式均不调用远程模型，不发送供应商、自动补跑选项或远程同意。整条链确实没有回执才可能重跑原选层；若链条断裂、循环、超出上限或不匹配，则拒绝提交而非扩大范围。

请求体可指定 `mode` 和 `provider`；旧调用省略 `mode` 时沿用所点任务的方式。仅本地永不取供应商密钥或发出模型请求。两种远程方式只要有非分段层待跑，必须重新确认本次外发；从本地切到远端不能把 `local` 当成模型供应商。仅剩原文分段时无需外发。自动补跑预算不继承，重复提交同一重试编号不得改动父任务、方式、供应商或预算。

## 2026-12-20 工作台与混合重试

工作台索引与自动标注共用十个图层名称。分词随词性展示，可开关正文边界，只有分词成功时可单独查看。关键词、原文分段、语义和错误可直接定位，关系与事件同时提供原文和图表入口。空结果、待处理、未选择和失败分别呈现。

新建任务时，混合模式和仅大模型的发送与一次补跑选项默认选中，在当前页面内按模式分别记住取消操作。仅在用户点击提交后执行。仅本地和仅处理原文分段的任务隐藏远程选项。下文混合重试的授权、身份校验和预算规则同样适用于仅大模型。历史记录中与此冲突的界面默认值以本节为准。

2026-12-10 增补：[多用户协作契约](collaboration-contract.md) 与 [服务器部署](server-deployment.md) 覆盖下方历史单人/局域网范围；十一层标注、码点、不可变修订及快照规则继续适用。

2026-12-11 用户统一登录成员的工作区功能，仅账户管理和派发任务限管理员；详见现行协作契约。

## 当前实现

Java 21 和 Spring Boot 3.5 提供 REST，通过 JDBC 复用 MySQL 8.4 表，并通过本地 JSON/NDJSON 管道调用 JavaScript 智能体。独立智能体 JSON/NDJSON 契约保持。发布端口 8090，开发后端 8081，Vite 5173。

- POST /imports 的 multipart 可附带 `limit` 和 `requestId`。`limit` 限 CSV，按来源顺序选择指定数量的非空单元，整份文件仍校验。GET /imports/{requestId} 返回正在写入的 `{completed,total}`，最终提交结果以原 POST 回执为准。
- POST /shutdown 接受 `{confirm:true}`，由启动工具管理且从本机页面执行。正在写入、导入或标注时返回 409。正常完成后关闭本项目数据库和 HTTP 服务。
- GET /model-logs 增加 `equivalentApiValue`、`unpricedCalls`、`pricingSource`，缓存筛选区分供应商命中、未命中、未知和本地结果复用。`cache=remote` 选择所有远程记录。

## 0.1.1 当前补充

本节优先于下面原 Web 交付记录。Java/Spring Boot 通过 JSON/NDJSON 调用 agent/bridge.mjs（Node.js 24），活动模块契约为 1.1.0。十一层定义见 annotation-contract.md；旧四层快照继续可读。产品 JSON 导出版本仍为 1.0.0，layers 加法扩展，TXT/MD 同步保留主客体、事件角色与修改建议。

- GET/PUT /api/v1/settings/model：provider 默认身份及 providers 数组；每项含 id/name/baseUrl/model/timeoutSeconds/maxOutputTokens/jsonMode。GET 仅给 hasApiKey，PUT 可填写 apiKey，空值保留原密钥，地址变更需重填。入队配置固定在内存，不把凭据写入持久任务请求。
- GET /api/v1/model-logs：provider/model/state/cache/query/page/size/sort 筛选；返回同一筛选快照的 rows/total/summary 及完整可选供应商/模型。`taskSeries` 在表格分页之前按非空 `jobId` 汇总最近最多 50 个标注任务；`dailySeries` 按北京时间日期汇总筛选后的全部调用，按日期升序返回，缓存命中率以缓存 Token 除以输入 Token 计算。远程输入、输出和缓存用量不完整时对应值为 null，本地复用单独计数。读取本地脱敏元数据，不估算货币费用。
- 每日图表为无调用记录的日期补充零值；只有本地复用、没有远程请求的日期，供应商缓存率按界面约定显示为零。已有远程请求但供应商未报告用量时仍显示未知，不虚构零值。
- 分块进度反映已实际处理的文本块，成功图层只在完整合并校验后返回。缓存命中也重新建立本次修订/结果身份并验证跨度。
- 新任务使用所选供应商。补跑可显式选用本次模式和供应商，有待跑远程层时，每次提交重新检查 `remoteConsent: true`。新任务和混合重试只有本次带 `autoRepair: true` 时，才允许每篇最多额外请求同一模型一次，所有分块共享预算。重试不继承旧任务预算，同一请求编号不得变更预算。网络超时、限流、鉴权或拒绝不自动重放。执行统计记录实际补跑和恢复的分块层数。正文、标注草稿、候选、保存快照和历史原文状态互相区分，历史无快照时不可导出当前版本。

以下为原 P04/P05 交付时的四层约定，冲突处以本节及 0.1.1 用户决策为准。

日期：2026-10-28。用户已确认三组方案；本文件冻结 P04/P05 必要规则，模块契约仍为 1.0.0。

## 需求的准确表述

基于现有 JavaScript 文本标注智能体，构建 Vue 3＋JavaScript＋Bootstrap 5 前端、Java 21＋Spring Boot 3.5 后端和 MySQL 8.4 存储的 B/S 软件。前端承担原文管理、交互标注、结果高亮和统计；后端承担导入校验、智能体调用、不可变修订/快照与恢复。实现“文本录入/导入 → 保存修订 → 自动候选或人工标注 → 显式保存快照 → 统计/JSON 导出”的单人工作流，多用户任务分配只保留扩展设计。

统一沿用 Apple DESIGN.md 与 preview 的视觉语言，维护离线设计 HTML、共享变量及开发者中心。开发者中心提供设计规范、整体/智能体/前端/后端/数据库 Archify 图、Changelog 和 GitFlow 可视化。新增规范登记来源、用途和兼容性，保持既有界面一致。

## 已确认约束

- Vue 3、Vite/npm、Bootstrap 5；Java 21、Spring Boot 3.5、Maven/JDBC；MySQL 8.4，结构脚本、SQL 备份/恢复；Windows 本地、当前 Chrome/Edge。Java 通过本地 JSON 子进程调用 Node.js / JavaScript；活动模块协议为 1.1.0。
- DOCX、UTF-8（允许 BOM）TXT/MD/CSV。TXT/MD/DOCX 整份正文一文本；CSV 首行三列列名，随后每格独立文本，重复不合并，保留来源逻辑记录号和列号/名。保留原文空格与换行，纯空白跳过并报告；不自动猜编码。
- 单文本最多 10,000 个 Unicode 码点。CSV 每文件最多 64 MiB、50,000 份非空文本，其余格式每文件最多 5 MiB。文件导入保持原子性，超限不截断。批量自动标注仍最多 500 份。启动时的初始语料导入沿用精确去重、幂等加入和保留来源的规则。
- 草稿只在当前页面保留；保存文本生成不可变修订，旧标注留历史，新修订当前快照清空。归档代替删除，可恢复；不承诺永久保留期限。
- 乐观并发 rowVersion；冲突 409，用户重新载入并保留本地草稿。自动推理只存候选，显式保存才更新当前快照；人工修正生成新快照，旧版不覆盖。
- Unicode 码点、0 起始左闭右开、UD 17 POS、五类 NER、重叠/重复/依赖按 annotation-contract.md；前后端均校验。
- 当前无登录，新安装默认监听 127.0.0.1；2026-10-28 用户后续明确授权局域网共享，可用本地配置开启网页监听及精确私网 Host/Origin 白名单，防火墙限定物理网卡、TCP 8080 与内网网段。MySQL 保持回环监听；访问者共享同一工作空间。远程模型发送需要逐次明确同意；本次用户已另行授权向当前 DeepSeek 发送代表性真实样本，其他范围仍不得外发，不承诺公网多用户安全性。

## REST /api/v1

请求/响应字段 lowerCamelCase；JSON UTF-8。错误为 `{error:{code,message}}`，不返回堆栈、原文、密钥。400 非法输入、404 不存在、409 并发/版本冲突、413 容量超限、503 模型/队列暂不可用。

| 方法及路径 | 语义 |
|---|---|
| GET /workspace | 工作台首屏，返回最近 16 份未归档文本的列表行 documents、任务摘要 jobs、统计 statistics 和元数据 meta。原有单项接口保留。 |
| GET /health、/meta | 本地健康与标签/限制/供应商说明，不返回凭据 |
| GET/POST /documents | 无参数兼容旧列表，网页按页获取摘要。创建文本 |
| GET/PUT /documents/{id} | 当前详情；以 rowVersion 保存新修订/标题 |
| POST /documents/{id}/archive | rowVersion＋archived；归档或恢复 |
| GET /documents/{id}/revisions | 历史修订及相应快照 |
| POST /imports | multipart file；原子导入、来源和跳过数 |
| POST /jobs | documentId、revisionId、tasks、provider、requestId、remoteConsent；幂等提交自动标注，202 返回队列任务 |
| GET /jobs、/jobs/{id} | 持久任务及逐层结果；失败与零结果分开 |
| GET /jobs/{id}/retry-plan | 只读核对当前重试任务可保留与待处理的图层；不返回原文、不入队。与提交共用修订、权限和回执链校验。 |
| POST /jobs/{id}/retry | 显式恢复失败层；不自动重试，不覆盖成功层 |
| POST /documents/{id}/snapshots | rowVersion、revisionId、candidateId 或人工 layers、baseSnapshotId、allowPartial；新建并发布快照 |
| GET /documents/{id}/snapshots/{snapshotId} | 原文修订、快照与同一快照统计 |
| GET /documents/{id}/exports/{snapshotId} | 下载 JSON 1.0.0，固定快照/原文/来源/统计 |
| GET /statistics | 未归档文档当前修订的已保存快照统计，缺层数量明确 |

人工 layers 使用智能体已存在的候选表达：分词 itemText；关键词 itemText；POS tokenIndex/label；NER itemText/label/occurrence。服务经同一 JavaScript 转换器生成可信位置/身份，不能接收客户端自报可信区间。未包含的层为未执行；合法空关键词/实体层为成功零结果。保存部分层必须 allowPartial=true。

## 存储与运行边界

物理结构由 backend/src/main/resources/schema.sql 定义，核心为文档、不可变文本修订、智能体任务/候选、快照、导入批次。19 个逻辑实体合并为版本化 JSON 聚合，不丢失条目、位置、尝试或来源身份。JSON 不是任意无校验数据：写入前按冻结契约转换/校验；当前不对单条标注做跨文档 SQL 检索。

所有写入使用事务；模型调用在事务外，任务先持久化再排队。重启将未完成任务标记 interrupted，用户显式恢复。过期修订的候选保留历史，不能发布到新修订。统计/导出从同一保存快照计算，不包含未保存草稿或候选。

多用户扩展需另行确认身份、角色、授权、任务归属、审计与并发；当前不伪造账户或分配能力。质量/性能阈值、真实语料外发、成员与正式课程日期仍分别受 D10/D09/D05/D12 约束。


## 本轮扩展

- `/developer` 为独立页面；`GET /api/v1/development/git` 返回最近 200 个实际提交/父节点/分支标记，`GET /api/v1/development/git/{40位提交}` 返回文件统计和限定公开源码范围的差异，不执行任意命令或路径。
- `GET/PUT /api/v1/settings/model` 只处理供应商、模型名称、超时，不返回或修改 API Key。设置落在忽略的 profile；每个任务在入队时固定一份设置，显式重试是新任务。
- `GET .../exports/{snapshotId}?format=json|txt|md` 均使用指定已保存快照；JSON 格式版本仍 1.0.0，文本导出含原文与各层条目/区间。
- 任务详情的 `progress` 只在当前进程执行期间返回真实图层检查点。stdout 以 NDJSON 传输检查点及唯一最终结果，后端只把完整最终回执持久化；重启仍按中断处理，不冒称保留了未持久化的检查点。
- 初始语料列表只显示来源摘要；单文档详情保留完整行列 occurrences。原始 CSV 和实际语料不属于公开部署包。

## 文本库读取与归档

GET /documents?page=1&size=24 只返回页内摘要，query 按标题和正文子串匹配，pending=true 限未保存，archived=true 限回收站。selection=true 单独返回全部匹配项的 id、rowVersion、currentRevisionId 和 title。GET /documents/pinned?ids= 接受最多 16 个逗号分隔的编号，返回未归档置顶元数据（id、title、rowVersion、currentRevisionId、currentSnapshotId、updatedAt）。侧栏按文档和当前修订匹配自动标注任务，未在最近一页的置顶文本使用同一规则。

POST /documents/archive-selection 接受 1 至 50000 个 {id,rowVersion} 的数组，成功返回 {count}，重复编号返回 400，版本或归档状态冲突返回 409，事务整体回滚。单条恢复沿用原接口。

## 成员资料和调用统计

GET /auth/me 返回 avatar（0 到 7）和当前账号已读公告编号数组 seenEditions。POST /auth/notices/{edition} 传入 userId 核对页面身份，账号变化返回 409，未知期次返回 400。仅标记当前会话账号，重复请求幂等。POST /auth/avatar 只接受当前用户的头像编号，其他编号返回 400。workspaceAvatar 和 versionAuthor 在启动时增量建表。修订和快照新增时记录会话用户名，旧记录作者留空。

GET /model-logs 支持 dataset（导入批次、manual 或 unknown）及 UTC ISO 时间范围 from（含）和 until（不含）。按筛选后的全部记录聚合 modelTokens 和 setTokens，明细排序后分页。日期选择采用北京时间。

## 共享团队与回收站

- 认证模式下 POST `/api/v1/auth/register` 接收 username、password、confirmation。账号为 3–64 位英文、数字或 ._-，密码为 12–256 个字符。注册复用登录限流和 Cookie，角色固定为 member。
- 文本列表和全选共用筛选。annotated=true 包含当前快照或当前修订成功、部分成功的任务。pending=true 取其补集。
- POST `/api/v1/documents/{id}/purge` 携带 rowVersion。仅彻底删除已归档且无协作记录、无进行中任务的文本。事务清除修订、任务、版本作者、快照和统计。外部备份、独立缓存和导入源文件不受影响。

## 批量清理与统计

POST /documents/purge-selection 接收 1 至 50,000 项由 id、rowVersion 组成的数组。只接受已归档、无协作记录且无进行中任务的文本。重复编号返回 400，版本或状态冲突返回 409。分组检查与删除共用一个事务，成功返回 count。客户端从确认时固定选择，完成后重读。

GET /statistics 的 recentEntities 按保存时间倒序返回全部未归档文本当前修订的已保存快照的实体类别计数。不返回文档编号或原文，空对象表示没有实体计数。keywords 按全库出现次数降序返回最多 220 项。

## 团队动态与标注助手

GET /activity 返回最近 30 条任务事件，GET /assignments 额外返回 currentSnapshotId。提交校验见[协作契约](collaboration-contract.md)。

GET /documents/{id}/assistant?userId=… 只读本人会话。POST 同一路径传 userId、version、revisionId、rowVersion、provider、model、baseUrl、remoteConsent、message、layers 和 thinking。服务端核对会话账号、修订与配置，原文取自数据库。首次问答成功才插入 documentChat。thread 可省略，默认 main。POST 子路径 /clear 校验本人和 version，有 thread 时仅删除指定话题，未传则清空本篇记录。每人每篇同时处理一轮，实例最多两轮，无自动重试。单问 4000、回答 16000、请求体序列化 300000 个 UTF-16 单元。

POST 子路径 /stream 与原 POST 共用鉴权、限流和版本检查。响应为逐行 JSON，progress 带 kind（reasoning 或 reply）和 text，complete 带已保存的 result。已开始输出后失败时返回 error。未收到 complete 则重新读取，不凭片段保存或自动重发。DeepSeek 和百炼请求流式响应并读取用量，其他兼容端点支持整包响应。

参考 [chat-demo](https://github.com/deepseek-ai/chat-demo)、[DeepSeek Chatbot](https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/) 与[上下文缓存](https://api-docs.deepseek.com/zh-cn/guides/kv_cache/)。系统指令保持固定，首条 user 消息按原文、分词、其余图层、命名实体、词性排列附件，嵌套对象按键名排序，再追加历史问答与当前问题。保留最近 40 轮，仅携带同话题、同修订、同供应商和地址的连续末尾最多 12 轮。窗口滑动时资料仍位于首部。模型的思考内容不进入下轮上下文。调用日志中前缀长度仅为估算，实际命中量依赖供应商 usage，缺失时为未知。

请求可附 requestId。POST 子路径 /stop 携带同一 userId 与 requestId，仅能停止本人该文档的当前轮。若 stopped 为 true，流返回 chatStopped，本轮不写入历史。进入保存阶段后返回 false。停止前已经生成的内容可能计费用量。

直接导出标注 JSON、查看事件关系图时传 localOnly=true。智能体仅接受匹配的本地指令，跳过模型调用和下轮远程上下文。view 只提供提问时附件中的文件数据、事件关系或语义摘录，前端按固定组件渲染。usage 中 input、output、cached 分开累计，未上报的值为 null，实际零命中保留 0。参考[百炼上下文缓存](https://help.aliyun.com/zh/model-studio/context-cache)。

回复包含 reply、version，远程流式调用另含 elapsedMs，可选 reasoning、thinkingMs、findings（核查依据）、evidence（原标注摘要） 和经人工标注契约校验的 task、items。普通回答作为文本显示，只有通过校验的图层进入差异卡。模型可按层返回完整数组或按原索引、词面和原标签定位的局部改动。校验后从有效条目重建预览和保存内容。每个话题末轮建议连同原图层、行版本和修订保存供重开比对。点击保存时调用既有快照接口，核对账号、原文修订与行版本并重新读取。关闭窗口不取消已发送的请求。

## 对话核查与用量

助手保留兼容的 task 和 items，additional 只含独立且通过校验的其他图层。rejected 列出未通过的层，checked 表示没有返回修改，不能据此判断全部正确。分词和词性不得在同一批中改动。仅最新建议带可保存的基线。每轮可保留不超过 100 项且 UTF-8 序列化不超过 16 KiB 的只读 diff。保存沿用修订与版本核对，仍须用户点击确认。

首帧前失败走常规 HTTP JSON，首帧之后使用 NDJSON error 帧。停止生成不追加对话，超时、拒绝、输出超限与连接失败不自动重发。已有语义、情感或意图标注的直接查看命令无需远程调用。

[百炼上下文缓存](https://help.aliyun.com/zh/model-studio/context-cache)和 [DeepSeek 前缀缓存](https://api-docs.deepseek.com/guides/kv_cache/) 均需以实际回执为准。完整匹配输入量的命中与未命中分项优先，其余字段互相矛盾时标为未知。缓存率按可比较记录的命中总量除以输入总量，本地复用不计入。提示版本升级后旧本地缓存保留但不跨规则直接复用。

## 工作台直接保存

工作台只显示命名实体、词性、情感、意图、错误五个行内图层，其他图层仍参与标注与快照。自动结果无需逐句确认，显式保存时传入布尔值 `directSave: true` 且不传 `reviewState`，只保存经服务端复验的有效层，不在新快照中继承历史疑点。旧客户端和历史快照仍可读取原有记录。没有有效图层仍拒绝保存，真实失败保留补跑入口。该选项不改变多人任务的提交与验收。
