---
name: Semanote Papilot Workspace
description: Papilot 工作面、Vue 业务组件与 Lingxi 交互图表的实际设计系统
colors:
  primary: "#0875ca"
  accent: "#0b8af0"
  primary-hover: "#0664ad"
  accent-soft: "#e5f3ff"
  accent-line: "#b3dbff"
  panel: "#ffffff"
  canvas: "#ffffff"
  ink-action: "#191b29"
  stamp: "#087975"
  paper-edge: "#ccd1ff"
  subtle: "#fafafa"
  hover: "#f0f0f0"
  line: "#e6e6e6"
  line-strong: "#d9d9d9"
  ink: "#1e1e1e"
  ink-secondary: "#5e5e5e"
  ink-tertiary: "#8f8f8f"
  green: "#14a35a"
  purple: "#8a46f0"
  red: "#e5482d"
  amber: "#f5a524"
  amber-text: "#a15c00"
  diff-added-ink: "#216e4e"
  diff-removed-ink: "#b32e1c"
  dark-diff-added-ink: "#75d59a"
  dark-diff-removed-ink: "#ffad9b"
  dark-panel: "#2c2c2c"
  dark-canvas: "#1e1e1e"
  dark-raised: "#333333"
  dark-line: "#444444"
  dark-ink: "#f0f0f0"
  dark-secondary: "#b3b3b3"
  dark-accent: "#3aa6ff"
  dark-accent-soft: "#1c3a57"
typography:
  headline:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "26px"
    fontWeight: 600
  title:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "18px"
  body:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0px"
  label:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "13px"
    fontWeight: 500
  caption:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "12px"
  metric:
    fontFamily: 'system-ui, "Microsoft YaHei", sans-serif'
    fontSize: "36px"
    fontWeight: 500
    lineHeight: 1.2
rounded:
  r-sm: "4px"
  r: "5px"
  r-md: "8px"
  r-lg: "12px"
spacing:
  xxs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  panel: "20px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
  section: "80px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.panel}"
    typography: "{typography.label}"
    rounded: "{rounded.r}"
    height: "28px"
    padding: "0 12px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    height: "28px"
    padding: "0 12px"
  button-bootstrap:
    typography: "{typography.label}"
    rounded: "{rounded.r}"
    padding: "5px 12px"
  library-search:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-md}"
    height: "36px"
    padding: "0 10px 0 30px"
  library-chip:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.r}"
    padding: "0 6px"
  dashboard-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-lg}"
    padding: "20px"
  settings-search:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    height: "32px"
    padding: "6px 8px"
  theme-switch:
    backgroundColor: "{colors.canvas}"
    rounded: "{rounded.r-md}"
    padding: "2px"
  theme-option:
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.r}"
    width: "32px"
    height: "30px"
    padding: "6px"
  workspace-header:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    height: "68px"
    padding: "0 20px"
---

# Design System: Semanote

## Overview

**Creative North Star: "Papilot 文本工作面"**

本规范记录 2026-12-12 用户指定的 Papilot 源码移植结果：白色面板置于白色画布，细线划分操作区，蓝色识别动作、选择与焦点。界面以紧凑工作控件承载文本、修订和十一层标注，使用 Smark 字标和透明立体图标。

这是对实际样式与 Vue 组件的提取，覆盖之前 Apple、紫色仪表盘及零散增补的视觉规则。页面构想以 [工作面契约](workspace-surface.md) 为据；变量以 [共享变量](tokens.css) 为据，几何与交互先经过 [Vue 适配样式](../../frontend/src/styles/papilot-workspace.css)，再由最后加载的 [组件细化样式](../../frontend/src/styles/papilot-refinement.css) 覆盖。本次文档提取不等于浏览器视觉验收。

**Key Characteristics:**

- 白面板、白画布、细边界，紧凑且可滚动。
- 蓝色承担交互，类别色承担真实数据。
- Papilot 外壳与文本库，中央正文及右侧标注索引，Lingxi 交互图表。

## Colors

### Primary

强调蓝用于焦点、列表选择和图表。顶部当前项、总览新建和工作区主要操作使用 --ink-action 与 --on-ink。链接及普通表单沿用 Papilot 蓝。亮边 --paper-edge 用于新建入口及快照封面。

### Secondary

绿、紫、红、琥珀承担状态及图表类别，琥珀文字使用独立的深色变量。标注仍使用 `--annotation-*` 家族，保留人名、地点、机构、时间、金额及情感的可区分编码；这些是业务数据色，不是第二套品牌色。差异新增与删除文字分别使用 `--diff-added-ink` / `--diff-removed-ink`，深色主题使用对应浅亮文字覆盖；背景仍采用 `--green-soft` / `--red-soft`，不将状态主色直接用于小字。

### Neutral

面板和浮层使用 `--bg` / `--raised`，外围画布使用 `--canvas`。主、次、辅助文字分别使用 `--text` / `--text-2` / `--text-3`；分隔线使用 `--line`，强化边界使用 `--line-strong`。深色覆盖由 `:root[data-theme="dark"]` 提供，完整状态色仍在 tokens.css，前置数据只列常用基础值。

**The Semantic Alias Rule.** 旧组件的 `--color-*` 与 Bootstrap 变量映射至当前 Papilot 变量；扩展界面沿用这些角色，不复制历史主题值。

## Typography

**Body Font:** 系统 UI 字体，中文回退 Microsoft YaHei；标题沿用同一字体。代码使用 `ui-monospace, Consolas, monospace`。没有需要下载或分发的展示字体。

### Hierarchy

前置数据记录页面标题、面板标题、正文、控件、元数据和主指标的实际级别。三级标题采用 (15px)，文本详情标题采用 (22px)，卡片指标采用 (22–24px)。按钮和数字使用字重 (500)，正文 (400)，主要标题 (600)；旧规范“不用 500”已失效。余额数字使用等宽数字特性。

工作台正文级别不等于原文阅读器字号：阅读器继续由阅读偏好控制，不能为了统一控件密度缩小原文。上游部分细节仍有更小字号，未将其提升为新增界面的字号标准。

**The Content Type Rule.** 原文、控件、元数据分别使用各自层级，图表轴标签沿用元数据级别，数字大小不表达模型质量。

## Layout

桌面外壳铺满 (100dvh)，左侧工作区栏 (240px)，右侧悬浮导航区 (68px)；主内容在剩余空间滚动。桌面收起侧栏时栅格首列变为 (0px)，侧栏隐藏，左缘悬停临时显示，标题栏开关可固定展开；偏好保存在本机 `semanote.sidebar`。页面无旧版最大宽度限制；普通内容内边距 (24px)，标注内容 (20px)。不把共享变量中保留的旧 `--content-width` 当作当前外壳宽度。

文本库采用左列表、右详情，列宽 `minmax(300px,40%) minmax(0,1fr)`，两面板间距 (12px)，列表与详情分别滚动；选中文本后显示概要及更改历史。文本筛选提供待标注、全部和回收站；删除须确认，逻辑删除保留原文和标注历史，回收站提供恢复。标注编辑器保留中央原文与右侧索引，不被文本库双栏布局替代。

总览为 `1fr 1fr 1.6fr` 栅格、间距 (16px)。常用间距见前置数据；保留的大间距适用于展示预览，不要求业务属性行照搬展示节奏。

| 条件 | 实际适配 |
|---|---|
| ≤1200px | 总览改两列，最近文本跨两列 |
| ≤900px | 文本库左列为 `minmax(260px,44%)`，详情头部调整 |
| ≤900px（设置） | 设置分类列缩至 180px，供应商卡片为两列 |
| ≤833px | 既有标注工作面按原文、图表、左右证据、详情排序 |
| ≤760px | 侧栏改抽屉及遮罩；标题栏保留开关；文本库列表与详情轮流显示并提供返回；设置分类改横向滚动，隐藏分类搜索，供应商及属性字段改为单列 |
| ≤560px | 总览单列，环图图例单列，趋势图高度 230px；设置继续采用横向分类 |
| coarse pointer | 适配层明确列出的导航、按钮、图标、筛选与设置入口至少 44px；输入字号 16px |

预览保留原连续章节与章节布局；章节展示顺序不是业务操作页栅格。开发者中心沿用当前表面和选择变量，内部 Archify 图保留其独立语义。

## Elevation & Depth

面板使用 --paper-shadow 的近距边缘和柔和投影。菜单与右下角通知采用更明显的浮层阴影。最多同时显示三条轻提示，4.5 秒后消失，悬停或聚焦时暂停。需要用户处理的错误保留在操作位置。

### Shadow Vocabulary

| Token | 浅色值 | 用途 |
|---|---|---|
| `--shadow-xs` | `0 0 0 .5px rgb(0 0 0/.15),0 1px 3px rgb(0 0 0/.1)` | 控件、文本库面板、选中分段 |
| `--shadow-sm` | `0 0 .5px rgb(0 0 0/.18),0 3px 8px rgb(0 0 0/.1),0 1px 3px rgb(0 0 0/.1)` | 上游较高一层的小型对象 |
| `--float` | `0 0 .5px rgb(0 0 0/.12),0 10px 16px rgb(0 0 0/.12),0 2px 5px rgb(0 0 0/.15)` | 对话框、抽屉和图表提示 |

最终 `--shadow-control` / `--shadow-card` 映射 `--shadow-xs`，`--shadow-elevated` 映射 `--float`；前面保留的历史同名声明不是最终值。深色阴影取 tokens.css 的主题覆盖，遮罩使用 `--scrim`。

**The Surface First Rule.** 普通页面先靠表面与分隔表达分组，只有实现中的控件、文本库和浮层使用对应高度。

## Shapes

当前 Papilot 圆角为前置数据的四级：细节、操作、搜索/筛选槽、面板。上游文本库行还保留 (9px)，标签和按钮通常走紧凑操作圆角，状态圆点与头像保留圆形。旧 `--radius-*` 留作业务兼容映射，不能从过期注释恢复旧圆角值。普通主动作是小圆角，不能继续默认胶囊。

## Components

### Buttons

紧凑、带文字的明确动作。Papilot `.button` 基础高度 (28px)、两侧内边距 (12px)；Bootstrap `.btn` 最小高度 (32px)，使用 (5px 12px) 内边距，两类并存。工作区主按钮使用墨黑圆弧样式，次按钮使用白面板和细边界，图标按钮为 (32px) 方形；coarse pointer 覆盖按 Layout 执行，不宣称所有桌面控件已达到 44px。

上游按钮背景、边框、阴影过渡 (150ms)。焦点继续采用项目现有键盘焦点规则，禁用保留原生 disabled；轻按反馈缩至 98%，用户减少动效偏好优先。

### Chips

文本库状态标签紧凑，灰底、次文字。筛选槽使用灰底、内边距 (2px)、圆角 (8px)，当前项以白色滑块和近距阴影表示；文本库适配后的筛选按钮高度 (30px)，文字 (13px)。色彩之外保留状态文字。

### Cards / Containers

总览和图表使用 18px 面板圆角，青绿总数卡内缩 6px，内层圆角 13px。第二张摘要卡上下分区，首区使用浅灰紫。主按钮悬停轻抬 2px，选中行用浅蓝背景。

### Inputs / Fields

通用输入使用灰底、细线与紧凑圆角；文本库搜索无边框、搜索槽圆角 (8px)，左侧为搜索图标留位。标签明确描述字段，失败状态保持可恢复输入。宿主层将上游搜索焦点声明修正为 2px `--accent` 轮廓，外偏移 (1px)。

### Navigation

工作区与开发者中心只给导航控件本身加底色和阴影。空隙透明并允许滚动，窄屏侧栏在导航之上。开发者中心固定白色画布，保留系统和应用的减少动效设置。对话助手使用共享模型选择器，差异用文字与颜色同时区分新增和移除。

工作区侧栏承载主导航、最近文本与底部 Logo/当前用户；选中行为浅蓝底、主文字，普通项高度 (36px)。顶部以悬浮分段导航切换页面，右侧模型选择器支持搜索、最近三项及供应商配置入口。桌面折叠与窄屏抽屉分别维护；窄屏抽屉带遮罩，Escape 关闭，从侧栏进入设置时关闭抽屉。最近文本最多显示 16 项，按置顶优先、更新时间倒序；置顶 ID 存在本机 `semanote.pinned`，不代表服务端任务状态。行菜单提供重命名、置顶/取消置顶、确认后删除。开发者页面使用其自身顶部导航，背景及选中角色与工作区一致。

### Action Menu

`ActionMenu.vue` 使用浏览器原生 `popover="auto"` 顶层菜单，未加入模拟浮层或旧浏览器回退。菜单最小宽 (210px)，最大宽 `min(380px,calc(100vw - 16px))`，内边距 (6px)，菜单项最小高 (36px)。开启时按触发器位置测量，优先下方、空间不足时移至上方，与视口至少留 (8px)；窗口缩放或包含触发器的滚动关闭菜单，外部点击由原生 popover 关闭。

触发按钮提供 `aria-haspopup="menu"` 与展开状态，向下/向上键打开并聚焦首项/末项。菜单使用 `role="menu"` / `menuitem`，方向键循环跳过禁用项，Home/End 定位首末项，Escape 关闭并还焦触发器；Tab 关闭后继续浏览器焦点导航。选择动作先关闭并还焦，再调用动作。最近文本行在悬停、内部焦点或选中时显示菜单入口，≤760px 常显；危险操作保留文字与确认。

### Library Selection / Deletion

文本库按服务端条件分页，每页 24 份。选择本页只改变当前页，全选按当前筛选一次取回编号、版本、标题和修订编号，翻页保留选择，改变筛选或搜索清空选择。回收站支持恢复和按确认的编号、版本批量彻底删除。批量标注上限 500 份，发送前确认，提交时固定模型供应商和图层。

批量删除确认数量后，服务端分组核对版本并在同一事务中移入回收站。重复、失效或已归档的编号不会造成部分提交。成功后重读列表，冲突时保留选择供用户核对。封面按已保存快照在前 90 个码点上的实际区间着色，未保存时显示原文缩略图。

### Settings

原生 dialog 保留头部、内容、页尾。宽度 `min(1080px,calc(100vw - 32px))`，高度 `min(760px,92dvh)`；表单为 `58px minmax(0,1fr) auto` 三行。分类列 (216px)，右侧内容水平内边距 (24px)，内容独立滚动、标题 sticky 且最小高 (58px)；属性行最小高 (86px)、垂直内边距 (20px)，页尾独立保留保存操作。≤760px 对话框宽 `calc(100vw - 16px)`、高 `92dvh`，内容水平内边距 (16px)，标题最小高 (48px)，分类横向滚动。

分类搜索按分类名称筛选导航，不承诺全文搜索设置字段。搜索框采用灰槽、小圆角 (5px)、高度 (32px)，hover 显示细边界，焦点采用强调蓝 (2px) 轮廓及 (1px) 外偏移。属性控件默认透明边界与 `--bg-muted` 背景，hover 显示细边界，focus 显示强调边界与浅蓝轮廓。主题切换使用灰色分段槽 (8px)，图标按钮 (32×30px) 与 (5px) 圆角；选中项使用 `--thumb` 和 `--shadow-xs`。

模型供应商列表以三列卡片展示，每卡最小高 (100px)、内边距 (14px)、圆角 (12px)、细边界，包含图标、名称和状态；选中项使用浅蓝底与强调蓝边界。详情独立置于 (20px) 内边距的边界面板，凭据字段两列、间距 (16px)。≤900px 卡片改两列，≤760px 卡片与凭据字段均改一列。凭据仍由现有状态与接口维护，布局不改变数据授权边界。

### Annotation Workspace

中央原文与两侧图层证据保持既有结构及十一层数据身份；分词边界、关键词波浪线、词性色、实体底色与其他图层按业务契约呈现。选择和统计绑定修订/候选/草稿/快照，不把图表数量或覆盖率写成质量指标。

### 人工标注

分段仅控制视觉换行，不参与词项点击。指针聚焦用连续底色与下划线，键盘保留可见焦点。人工编辑时隐藏悬浮提示，保留划选和原文查找两种输入方式。候选与已保存版本用文字区分，失败原因和补标入口按需展开。

正文上方集中放置图层选择、撤销和重做。详情区承接当前图层的编辑与证据定位，窄屏编辑时紧跟正文，统计图表后置。保留现有纸面、边框、焦点和按钮样式。保存区同时呈现草稿层数和部分保存确认，不能只靠颜色区分状态。

标注工作台的「保存」是墨黑主操作规范的局部例外：一直显示蓝色和固定文案；已保存时仍可点击，用右下角提示避免重复写入。拆分箭头打开操作菜单，「导出为」再展开独立的侧边菜单，空间不足时贴边或换向，不挤压正文。词性索引保留原有按内容换行的圆角标签，颜色用于分类，中文与计数提供等价信息。

### Lingxi Charts

主图统一通过 Vue 生命周期包装 Lingxi 控制器，提供面积、曲线、柱状、环图、热力及三维视图；旧 Donut、Trend、Heatmap、ChartSettings、TaskUsageChart 和旧图表工具已移除。图表主色映射 Papilot 强调蓝，其他序列按语义色映射；趋势图通常高 (260px)，三维宿主高 (320px)，窄屏降为 (260px)。提示浮层使用浮层阴影、(8px) 圆角和 (10px 12px) 内边距。

实体分布使用单一图例，类别图的轴显示业务类别而非日期；图环与扇区的可访问标签使用实际业务标题、类别、数值和单位。用量视图提供指标、范围和视图切换，未知数据保留未知；缓存命中率只使用供应商返回的缓存 Token / 输入 Token。三维控制支持拖拽旋转、Shift 平移、缩放、0 重置及键盘操作。减少动效由系统偏好或 `data-motion="reduced"` 关闭工作区与设置动画/过渡；图表控制器同样接收该偏好，不能以动画替代数据回执。

## 交互与反馈

总览使用连续青绿过渡，快照保存率与自动队列分开展示。表头与面板同色，用细横线、排序方向和对齐区分信息。日期弹层支持方向键逐日或逐周移动。标注助手正文无外框，修改行展示图层、原词、位置和前后标签，保存使用墨黑主按钮。更新后的历史对照只读。设计示例支持滑动、方向键和按钮切换，粒子可暂停。

## Do's and Don'ts

### Do:

- **Do** 复用 Papilot 语义变量及现有兼容别名，浅色与深色分别核对。
- **Do** 保留中央原文和右侧标注索引，窄屏按内容优先顺序呈现。
- **Do** 让图表保留真实数据身份、未知值与文字说明。
- **Do** 沿用预览章节布局，同时同步当前主题和实际组件。

### Don'ts:

- **Don't** 从旧 Apple、紫色仪表盘或过期注释恢复另一套主题值。
- **Don't** 把图表类别色、Git 分支色或标注色当作新的品牌动作色。
- **Don't** 编造精度、进度、用量、截图或已完成视觉验收。
- **Don't** 把上游局部过小字号推广为可复用规则。
