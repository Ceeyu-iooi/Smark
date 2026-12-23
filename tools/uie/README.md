# 双模型生产候选服务

生产仅对 80 码点以内的短文运行 UIE Base，长文走 HanLP 2。

使用 [HanLP 2.1.8](https://hanlp.hankcs.com/docs/api/hanlp/pretrained/mtl.html) 的 20220626 ELECTRA Small 多任务模型 ner/msra 提议人名、地名、机构，[PaddleNLP UIE Base v1.1](https://github.com/PaddlePaddle/PaddleNLP/tree/develop/slm/model_zoo/uie) 提议组织机构名、时间、金额。Base 复用 NumPy 推理实现，尚未和原生 Paddle 逐分数校准。构建入口 Dockerfile 使用 dual-requirements.txt 与 fetch-dual.py，校验上游模型摘要，仅服务器构建时下载，不随仓库分发。模型适用范围及许可遵循各自上游，重新分发前另核验。详见[部署](../../docs/server-deployment.md)。

## 本地实验分支

只在隔离环境使用以下选项。默认镜像未安装 ONNX Runtime，也没有纠错权重。这些开关来自服务进程环境，HTTP 请求无法指定模型路径。实验环境使用本地只读资产，并设置 `HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`、`SEMANOTE_DUAL_NLP=1`。Node 端同时打开 `SEMANOTE_DUAL_NLP=1`、`SEMANOTE_UIE_HINTS=1`。服务只监听本机回环端口。现有长文实体路由保持不变。

### UIE Base 的 ONNX CPU 路径

1. 在已有 NumPy 推理依赖的独立导出环境加装 `onnx==1.16.2`，保持 `numpy==1.26.4`。执行 `python tools/uie/export_base.py <Base目录> <新文件.onnx>`。输入需为固定摘要的原始 Base 权重、词表和配置。仅在受信任、不可被其他用户改写的目录内导出。已有文件不会被覆盖。
2. 导出文件 SHA-256 应为 `023abe3ce5bb0a9eb3ecdf6edbfd0da689c6907ad2e3f5dd0846ec784acb52d7`。实验 worker 另装 `onnxruntime==1.23.2`，配置 `SMARK_UIE_ONNX_PATH` 为导出文件的绝对路径。启动方式仍为 `python tools/uie/serve.py --model-dir <含HanLP和Base的目录> --keyword-model-dir <BGE目录>`。初始化会核对图文件和词表，校验失败直接报错。移除该变量并重启可恢复 NumPy。
3. 只处理单条无填充输入，编码后连同提示词和特殊符号限制为 256 个 token。沿用原分词、区间解码和上层置信度门槛。两个后端共用 UIE，启用前需另验混合模式，不能将局部加速直接推广到整个平台。

### 本地角色、评价和纠错

- 纯本地模式复核短句时，HanLP 的依存、语义依存、角色和专名证据必须互相吻合。Node 再检查词序、原文位置及整句覆盖。共同施事分别建立关系，事件保留施事组。移交类关系指向接收人，事件保留被移交物品。缺少证据的分句不会被丢弃后按整篇成功返回。
- 评价层只对有主观线索的短句调用本机 UIE，每篇最多 6 句、3 条不同待判句，每条最多 80 码点。无法确认的句子保留待复核状态。转述与评价术语不能仅凭褒贬词直接投票。
- 纠错模型默认关闭。在 worker 端设置 `SMARK_CSC_DIR`，指向 [MacBERT4CSC 固定版本](https://huggingface.co/shibing624/macbert4csc-base-chinese/tree/615e6e09ef9a69ec487bc7c641ec3a311e2c11b9) 中三个文件所在目录，文件名和校验值见 `spelling.py`。在 Node 端设置 `SMARK_LOCAL_CSC=1`。可另设 worker 的 `SMARK_CSC_COMPACT=1`，只用半精度存储编码器线性层权重，逐层恢复单精度计算。先在目标 CPU 和容器限额内测量耗时和峰值。
- 纠错建议限 256 码点内的单字替换，经过词条、专名、代码、引用和置信度过滤，不能自动改原文。清除三个纠错变量并重启即回到规则扫描。模型文件、真实语料及输出不进入版本库。

在隔离环境设置 `UIE_TEST_MODEL_DIR` 为 Mini 目录、`UIE_BASE_DIR` 为 Base 目录，同时提供上面的图和纠错目录并执行 `python -m unittest discover -s tools/uie`。未提供资产的可选测试会跳过，请核对跳过数。执行 `node --test --test-concurrency=4 "agent/*.test.js"` 检查本地、混合与大模型路径。

纠错请求在前 128 个码点使用 450 ms 等待预算，之后每码点增加 2 ms，总预算上限 700 ms。超时保留原规则结果，校验时需单独观察纠错模型响应，不能用扫描完成率替代模型返回率。语法和情感辅助仍为 450 ms。

以下仅供旧 Mini 离线回归，生产不走这条路径。

## UIE Mini 本地候选实验

本机默认关闭；旧版通过 Compose 侧车启用，不增加公网监听口。它仅提议显式时间和金额的 Unicode 码点区间；Node 从原文反取、验证边界和类别，随后作为候选交给现有标注模型。它不能把关系、事件或实体图层直接保存为成功。勾选了命名实体的任务会调用这个候选服务，超过 480 码点、超时、不可用或本地服务正忙时都使用常规路径。模型只监听 `127.0.0.1:8089`，不要将它发布到公网。

## CPU 兼容与回归

旧版使用 PaddlePaddle 3.2.2，在无 AVX 的 x86-64 环境可在导入阶段触发非法指令（退出码 132），此时尚未监听 8089。现用 NumPy、SciPy 和 WordPiece 分词器直接运行同一套 UIE Mini v1.1 权重：六层 ERNIE、自注意力、起止概率和原文码点区间。没有用正则结果代替模型预测。只支持这组固定摘要的模型，不接受请求指定权重或文件路径。

镜像构建阶段以非 root 身份断网运行 `test_mini_cpu.py`。它核对离线参考样例的区间与分数、含 emoji 和 CRLF 的重复句、无实体及摘要拒绝。示例用于兼容回归，不是质量评估。部署流程还会在切换 Web 前后分别用原有 Node 探针核对真实的时间和金额候选。

## 隔离试用

1. 使用 Linux x86_64、Python 3.12，在项目之外建虚拟环境；安装 `tools/uie/requirements.txt`。不要求前端用户装 Python。
2. 仅从 [PaddleNLP Taskflow 官方资源表](https://paddlenlp.readthedocs.io/en/stable/_modules/paddlenlp/taskflow/information_extraction.html)下载 `uie-mini` v1.1 的模型，以及同资源表的配置、词表文件到本地目录。服务会在载入前校验 5 个文件的固定 SHA-256，不自动下载权重。不将权重、原文或本地配置提交到仓库，打包或分发前另确认许可。
3. 可先用 `UIE_TEST_MODEL_DIR=<模型目录> python tools/uie/test_mini_cpu.py` 做离线回归。运行 `python tools/uie/serve.py --model-dir <模型目录>`；启动后同一网络命名空间的 Semanote 后端设置 `SEMANOTE_UIE_HINTS=1` 再启动。留空或设为 0 即关闭，无需改数据库。
4. 选一篇公开或自拟短文本，在自动标注中勾选实体层。执行栏显示传给标注模型的新增 UIE 候选数量；0 也可能是规则已有同一候选。用原文位置和类型判断，不把候选数量当准确率。补跑仍是独立选项。

试用版的 HTTP 示例只接受回环请求，不接受浏览器 Origin。不要把两套模型和线程压进生产 web 容器的现有内存配额。若在容器测试，先为独立 worker 验证资源预算与同一回环网络；不要将 endpoint 改成互联网地址。
