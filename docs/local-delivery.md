# Windows 本机课程交付

交付给另一台电脑时，只传递程序、源码和原创示例。请勿复制本机 profile、数据库目录或运行记录。需要 Windows x64、Node.js 24、JDK 21，源码构建另需 Git。首次下载工具需要联网。在可写目录解压，以下命令均在含 VERSION 的项目根目录运行。

## 首次启动

若交付包内已有 frontend/dist/index.html 和 backend/target 下的可执行 JAR，使用以下命令。

~~~powershell
node tools/download-web-tools.mjs --source=official
node tools/local-web.mjs start
~~~

从纯源码构建改用 `node tools/setup.mjs --source=official`。该命令下载校验后的工具、构建前后端并启动。可按[运行手册](web-usage.md)选择国内源。后续双击 start.bat 即可。若默认 Web 端口被占用，先在同一终端设置 `$env:SEMANOTE_LOCAL_PORT='18177'`，启动与停止均使用这个端口设置。

浏览器访问启动器打印的地址，默认 http://127.0.0.1:8090 。浏览器通过 HTTP 调用 Spring Boot，后者通过 JDBC 访问项目专用的 MySQL 8.4，智能体由后端调用本机 Node.js。发布模式由后端提供前端页面，无需再开 Vite。

## 账号和示例

~~~powershell
node tools/local-web.mjs accounts
node tools/local-web.mjs demo
~~~

在首次部署的 Windows 用户下使用交互终端，不重定向输出。首次空库在同一事务内创建 admin 管理员和 member 普通成员，两者使用独立随机密码。数据库只保存加盐派生值，本机初始密码用 Windows 当前用户的 DPAPI 加密保存。请私下查看并及时改密。命令只显示最初生成的值，不能找回修改后的密码。已有账号的数据库不会被重置或补建演示账号。服务器仍按[服务器手册](server-deployment.md)单独初始化，禁止把本机演示密码用于公网。

demo 仅导入[原创读书会文本](../examples/classroom.sql)，可重复执行，刷新文本库即可查看。它不创建用户、快照或任务。无需配置云模型也能人工标注、检查已有标签、查看功能卡并演示协作。

## 数据库与开发

- 由[本机启动器](../tools/local-web.mjs)初始化 127.0.0.1 上 3307 端口的 semanote 库，字符集 utf8mb4。请确保该端口空闲。凭据在 profile/runtime，数据在 profile/runtime/mysql-data。不要移植这些文件。
- Spring 启动执行[完整建表 SQL](../backend/src/main/resources/schema.sql)。[索引迁移](../backend/src/main/java/io/semanote/data/SchemaIndexes.java)按现有结构增量处理，[快照统计](../backend/src/main/java/io/semanote/data/SnapshotMetricsStore.java)升级标签宽度并补齐分类。升级前运行 `node tools/local-web.mjs backup`，保留原数据库。
- 开发时先停止发布后端。执行 `npm --prefix frontend ci` 恢复开发依赖，`node tools/local-web.mjs dev` 启动 8081 后端，另一终端用 `npm --prefix frontend run dev` 启动 5173 前端。Java 代码变动后重新构建。

## 双角色复现

1. 用两个独立浏览器配置分别登录。管理员派发读书会文本给 member，指定 admin 验收。普通成员能操作共享文本，不能管理账户或派发任务。
2. 成员在原文添加标注，保存快照，提交任务。管理员核对提交版本后通过。后续共享编辑不改变已提交版本。
3. 分别退出、重新登录，确认任务状态。执行以下命令，再打开浏览器检查账号、文本与快照仍在。

~~~powershell
node tools/local-web.mjs stop
node tools/local-web.mjs stop-database
node tools/local-web.mjs start
~~~

本次用本机空库实测了重复导入、两种角色登录、普通成员权限拒绝、派发、保存、提交、通过、退出与重登。停止服务及数据库再启动后，账号和任务记录可回读。另用隔离数据库两轮验证并发提交及验收，四个客户端同时保存同一版本时仅一个成功，其他收到版本冲突。以上为本机验证，未代替异机验收。
