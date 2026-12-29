# 服务器部署

浏览器访问 [Smark](https://smark.ceeyuiooi.com)。Vue 静态资源、Spring Boot、Node 智能体与 MySQL 运行在服务器；浏览器只负责交互与展示。已有 Windows 本机模式仍可使用。

## 运行目录

| 位置 | 用途 |
| --- | --- |
| `/opt/semanote/source` | 独立 Git 检出与部署入口 |
| `/opt/semanote/environment` | 600 权限的数据库与初始管理员凭据 |
| `/opt/semanote/runtime` | UID 10001 的模型配置、缓存与脱敏运行资料 |
| Compose `database` 卷 | MySQL 持久化数据，不随代码替换 |
| `/opt/semanote/backups` | 更新前 SQL 备份，不能公开 |

`deploy/compose.yaml` 仅把 Web 的 8090 映射到服务器回环；MySQL 不发布宿主端口。OpenResty 在 443 终止 TLS 并转发到回环服务。域名与 HTTPS 来源严格匹配，生产模式开启身份验证，容器使用非 root 用户、资源上限与权限约束。模型配置供已登录成员共享；账号管理与任务派发限管理员。

服务器使用 `X-Frame-Options: SAMEORIGIN`，只允许同源文档被嵌入。开发者中心的设计规范、系统架构、智能体/前/后端/数据库框架和变更记录都在中心内直接内嵌呈现，不再跳转新标签页；Git 时间轴和调用日志同样在中心内。跨站嵌入仍被拒绝。

## 首次安装

从已核验提交检出源码，参照 `deploy/.env.example` 在受限环境文件中设置独立随机凭据。准备 UID 10001 可写的运行目录。配置 1Panel 已有 OpenResty 站点、证书与反向代理，再执行 Docker Compose 构建及启动。不要上传本地 `profile`、真实语料或数据库。

构建使用 Node 24、JDK 21、Maven、Vue/Vite 和 Spring Boot 测试；运行镜像只保留 JRE、Node、Git、后端 JAR、前端成品、智能体及必要许可证。`network: host` 只用于 Linux 构建，解决该服务器 Docker 构建网络无法解析外部域名的问题，不改变运行容器的数据库隔离。

## 公网域名切换

主地址为 `https://smark.ceeyuiooi.com`，迁移期保留 `https://semanote.ceeyuiooi.com`。两者指向同一个实例；账号与数据不迁移，换域名后浏览器可能需要重新登录。只合并代码不会创建 DNS 记录、签发证书或重载 1Panel。

1. **核对现状。** 记录旧域的 DNS、现有反代绑定、证书覆盖范围和 `/api/v1/health` 响应。备份当前站点配置；保留旧域和证书。不要改 Compose 项目名、MySQL 卷或凭据。
2. **配置两个准确来源。** 当前镜像接受 `SEMANOTE_CANONICAL_ORIGIN`（新域）和 `SEMANOTE_PUBLIC_ORIGIN`（旧镜像也能读取，迁移期间保留旧域）。两个来源只接受各自站点的浏览器写请求。均填写不带路径、末尾斜杠或通配符的 HTTPS 地址。自建实例仅需设置自己的 `SEMANOTE_PUBLIC_ORIGIN`，另一项未设置时沿用它。
3. **准备入口。** 给新域添加与已确认源站一致的 DNS 记录。在 1Panel 为新域绑定证书与反代，或使用覆盖新旧域名的 SAN 证书；不要给新域套用仅包含旧域的证书。参考 [OpenResty 双域样例](../deploy/nginx.conf.example)，以面板实际配置为准，确认配置测试通过再重载。上游仍为 `127.0.0.1:8090`；MySQL 不开放公网。
4. **验证和回退。** 用浏览器分别在两个域名登录，核对首页、静态资源与开发者中心；只在合成测试文本上验证保存。可用以下只读探针逐域检查 TLS、HTTP 和应用健康；不要用 `-k` 忽略证书错误。新入口或镜像有问题时，继续使用旧域，恢复此前站点配置或镜像。旧镜像只认 `SEMANOTE_PUBLIC_ORIGIN`，无需改数据库。

   ```bash
   for host in smark.ceeyuiooi.com semanote.ceeyuiooi.com; do
     curl -fsS --max-time 10 "https://$host/api/v1/health" || exit 1
   done
   ```

只有在确认新入口、登录和保存都可用后，才考虑将旧站导航重定向到新站。旧会话和写请求不应跨站重放。

## 自动更新

GitHub Actions 工作流在 `develop` 更新时触发，并串行执行部署：集成分支的每次合并都会自动构建并发布到服务器。`main` 仍是发布基线，release PR 只做版本事实记录，不再承担部署触发；需要固定版本时用 `workflow_dispatch` 手动指定提交。

仓库 Secret 为 `DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_KEY`、`DEPLOY_KNOWN_HOSTS`。连接器不提供 Secret 写入接口，本轮使用已登录的 GitHub 设置页写入，并核对四项名称。部署 SSH 公钥在服务器设置为只能执行固定部署入口（`/opt/semanote/actions-entry.sh` 的 `command=` 强制命令，只接受 `/opt/semanote/source/deploy/deploy.sh <40 位 SHA>`），禁用转发和交互终端；不复用登录密码。主机密钥固定后再连接，不关闭主机校验。

`deploy/deploy.sh` 获取 `origin/develop`，核验提交是 develop 祖先、干净检出及互斥锁；先构建和测试，再备份数据库，启动新镜像并检查健康。失败时切回上一应用镜像；数据库不自动降级或删除新增表。备份恢复须先停写、核对目标和新数据，不能把代码回滚当作数据恢复。

切换部署分支时存在一次引导依赖：脚本由服务器检出自身的副本执行，而强制命令只放行那个固定路径，所以从 main 切到 develop 前必须先让磁盘上的脚本变成 develop 版本——在服务器用管理员通道执行 `cd /opt/semanote/source && git fetch origin develop && git checkout -B develop origin/develop`，之后 Actions 触发的自动部署才会通过祖先校验。不要再尝试把脚本通过 `ssh "bash -s"` 内联下发，强制命令会拒绝并输出 `This key only deploys a main revision`。

`deploy/nginx.conf.example` 只是样例，线上反代由 1Panel 管理，站点配置为 `/opt/1panel/www/conf.d/semanote.conf`，不随代码发布。为允许开发者中心同源内嵌，本轮把该文件的 `X-Frame-Options` 从 `DENY` 改为 `SAMEORIGIN`（改前备份 `semanote.conf.bak-20261210`），`docker exec <openresty 容器> nginx -t` 通过后 `nginx -s reload`。修改该文件需要管理员通道，不在 Actions 权限范围内。

首次部署及后续运维凭据保存在本地受忽略资料中，不放入本文件。服务器关闭自助注册。管理员创建账号后，成员可读写全部共享文本、使用及更新团队模型配置。公网实例只能放可公开数据。没有邮件找回密码或组织隔离。

## 测试和恢复

`tools/verify-collaboration.mjs` 仅允许带 `SEMANOTE_ISOLATED_TEST=true` 的隔离环境执行。它会创建合成文本和测试账号，因此不得指向实际工作数据库。可选 `--remote` 仅发送脚本内原创合成文本。

本机开发依赖恢复：`npm ci --prefix frontend`。构建后保留 `frontend/dist`、后端 JAR、锁文件与许可，再执行 `npm prune --omit=dev --prefix frontend`。服务器用已保留镜像回退应用；源码恢复使用现有 Git 基线与提交，先检查新改动，不使用硬重置。

## HanLP 2 与 UIE Base 候选服务

发布时，若当前运行的 NLP 容器属于本项目，镜像标签指向目标版本的祖先提交，标签解析出的镜像 ID 与运行实例一致，且两个提交的 `tools/uie` 构建目录完全相同，则复用该镜像。Web 仍按目标版本构建。任一检查不满足时重新构建 NLP 镜像。需要主动更新基础镜像或依赖时，在执行发布脚本的进程环境中设置 `SEMANOTE_REBUILD_UIE=1` 并按需刷新构建缓存。两种路径均保留切换前的隔离探针和切换后的线上探针。

生产叠加 deploy/compose.uie.yaml，Web 通过 SEMANOTE_UIE_HINTS=1 和 SEMANOTE_DUAL_NLP=1 启用。服务仅监听共享网络命名空间的 127.0.0.1:8089，无数据库挂载、密钥或公网端口。构建下载并校验权重，先在无外网的独立容器验证人名、地名、机构、时间、金额，再切换 Web 并重复验证。需至少 1.5 GiB 可用内存及 4 GiB Docker 磁盘。切换后探针失败恢复旧 Web 并关闭可选服务。可用基础 compose.yaml 单独启动 Web 回退。

实体、关系、事件任务共享候选。每篇最多 1280 码点，一次回环请求，80 码点以内使用双模型，更长文本仅用 HanLP 2，按标点切为最多 220 码点，硬切时重叠 50。进程内按全文摘要缓存最近 256 篇的位置与类别，不存原文。交互请求最多等待 500 毫秒，超时后服务可继续计算并留存位置供后续请求复用。发布探针单独允许 30 秒冷推理，并用正式时限核验重复请求，忙碌、超时或不可用时退回原路径。原始 Java HanLP 保留，新增候选不直接写入结果。见 [模型来源与限制](../tools/uie/README.md)。
