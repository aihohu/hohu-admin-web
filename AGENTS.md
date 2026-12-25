# AGENTS.md

本文件适用于 `hohu-admin-web/` 目录及其所有子目录。仓库根目录的 `../AGENTS.md` 仍然生效；如有冲突，以本文件中更具体的 Web 前端规则为准。

## 项目定位

`hohu-admin-web` 是 hohu 管理平台的 Vue 3 管理后台，使用 TypeScript、Vite、Naive UI、UnoCSS、Pinia、Vue Router、Vue I18n 和 `@elegant-router`。Node.js 要求 >= 20，包管理器使用 pnpm >= 10.5。

主要目录：

```text
src/
├── assets/       # 静态资源
├── components/   # 通用组件
├── hooks/        # 组合式逻辑
├── layouts/      # 页面布局
├── locales/      # 国际化资源
├── plugins/      # Vue 插件注册
├── router/       # 路由实例、守卫和生成结果
├── service/      # 请求客户端与类型化 API
├── store/        # Pinia stores
├── styles/       # 全局样式和 SCSS
├── theme/        # 主题配置
├── typings/      # 全局与 API 类型
├── utils/        # 通用工具
└── views/        # 路由页面
tests/e2e/        # 端到端测试
```

应用入口是 `src/main.ts`，路由入口是 `src/router/index.ts`。开发服务器默认运行在 `http://127.0.0.1:9527`，并代理后端 `http://127.0.0.1:8000`。

## 开始工作前

1. 先定位对应页面、API 服务、类型定义和 store，确认改动是否跨越前后端契约。
2. 新页面、业务流程、重构、重要交互及跨模块变更先按[开发流程](https://github.com/aihohu/hohu-admin/blob/main/docs/DEV-GUIDELINES.md#先确定设计与验收)更新内部设计。跨仓共用一份主规格，优先沿用工作区 `.local/docs/specs/` 的原文或受控协作空间中的版本。
3. API 路径、请求、响应、错误码、权限或状态机变化先明确边界和验收用例，再同步两端实现。公开手册按[文档规范](https://github.com/aihohu/hohu-admin/blob/main/docs/DOCUMENTATION.md)记录已交付行为。
4. 遵循现有 Naive UI、UnoCSS、主题变量、布局和组件模式，不为局部需求引入第二套设计体系。
5. 不要顺手修改任务无关文件，不要覆盖用户已有改动。

纯文案、样式小修和测试补充无需新建规格。根因明确、契约不变且不涉及上述边界的单模块修复可直接进入 TDD，在已有规格或任务中补回归说明。

## 版本与分支

- 开发前必须遵循 [版本与兼容发布规范](https://github.com/aihohu/hohu-admin/blob/main/docs/VERSIONING.md)，明确目标产品版本、组件版本及所属发布范围；Web 与后端正式发布版本必须和产品完全同号。多仓工作区优先读取本地 `hohu-admin/docs/VERSIONING.md`，单独克隆本仓库时使用上述主规范。
- 日常代码从目标版本分支建立 `feat/*` / `fix/*`，通过 PR 合回 `release/<version>`，验收后合入 `main`；不得直接在 `main` 混合日常开发。紧急修复按主规范执行。
- 保留已有未提交改动，不自动搬迁、丢弃或混入其他版本。提交、推送、合并和正式发布须有明确授权。在已确认的仓库、动作、目标和候选限制内沿用授权。新提交仍须验证，限定 SHA 的授权不外推。

## 开发命令

在本目录执行：

```bash
pnpm install
pnpm dev
pnpm build
pnpm build:test
pnpm lint                 # 自动修复，可能改写源码
pnpm fmt                  # 格式化，可能改写源码
pnpm typecheck
pnpm gen-route
pnpm exec vitest run
```

不要混用 npm、yarn 或其他 lockfile。不得手工修改依赖目录或构建产物。

## TDD 与交付流程

每个行为变化遵循：

1. 先添加失败的组件、store、工具或交互测试。
2. 运行最小测试范围确认测试因目标行为失败。
3. 实现最小改动，不混入无关重构。
4. 运行 `pnpm exec oxlint`、`pnpm exec eslint .`、`pnpm exec oxfmt --check` 和 `pnpm typecheck`。冻结复审使用这些只读命令。`pnpm lint` 和 `pnpm fmt` 会改写文件，限开发阶段使用并核对差异。
5. 开发过程中执行相关回归。功能完成和交付验收执行前端全量测试，涉及构建配置或路由时再运行 `pnpm build`。
6. 覆盖率不得低于 70%。
7. 将设计决策和回归路径回填到原内部规格。仅重跑 CI 或复审时，在原验收记录追加结果。公开手册不写阶段计划、内部决策或一次性验收成绩。

单元测试由 Vitest + jsdom 执行，文件放在 `src/**/__tests__/**/*.spec.ts`。浏览器测试放在 `tests/e2e/`，遵循已有环境配置与 fixture。

## 页面、路由和权限

- 页面放在 `src/views/<module>/index.vue` 或符合现有路由约定的子目录。
- `@elegant-router` 在 dev server 运行时监听 `src/views/` 并自动生成路由；新增页面后通常不需要手动执行 `pnpm gen-route`。
- 只有 dev server 未运行、CI/脚本需要预生成结果或路由未同步时才手动执行 `pnpm gen-route`。
- 不要把生成路由当作主要手写扩展点；业务路由元数据按项目现有约定维护。
- 页面访问权限、按钮权限和后端权限码必须一致，权限码格式为 `<module>:<resource>:<action>`。
- 不要仅在前端隐藏按钮来代替后端鉴权。

当前业务页面主要位于 `ai`、`app`、`home`、`marketplace*` 和 `system` 模块。新增功能优先归入既有业务边界，不创建语义重叠模块。

## API 与类型

前端调用链保持为 `View/Component -> service/api -> request client`：

- API 封装放在 `src/service/api/<module>.ts`，页面组件中不要直接创建 axios/fetch 客户端。
- 对外导出统一从 `src/service/api/index.ts` 组织，避免页面依赖深层实现路径。
- API 类型放在 `src/typings/api/`，使用 `declare namespace Api { namespace Module { ... } }` 组织。
- 后端 FastAPI OpenAPI `/docs` 是接口契约事实源；禁止靠页面实际返回值猜测类型。
- 不使用 `any` 绕过契约问题；未知数据先用 `unknown` 并在边界收窄。
- 请求取消、错误提示、token 刷新和字段转换复用现有请求层，不在每个页面重复实现。

必须保持跨项目契约：

- 响应为 `{code, msg, data}`，成功业务码为 `200`。
- 分页为 `{records, total, current, size}`。
- 使用 `Authorization: Bearer <jwt>`。
- 前端字段使用 `camelCase`，后端字段使用 `snake_case`，依赖既有转换链路。
- Snowflake ID 始终按字符串处理，不能转为 `number`，不能进行会丢精度的算术。
- 时间按 ISO 8601 UTC 接收，展示时再转换为用户本地时区。
- 业务错误优先按稳定 `errorCode` 映射 i18n 文案，不依赖后端临时中文消息做逻辑判断。

## 状态与组件边界

- 跨页面、跨布局或需要持久化的状态放在 `src/store/modules/` 的 Pinia store。
- 页面局部、生命周期短的状态保留在组件或 composable 中，不要全部提升到全局 store。
- 可复用业务逻辑抽到 `src/hooks/`；无 Vue 状态依赖的纯函数放到 `src/utils/`。
- 通用 UI 放在 `src/components/`，业务专用组件与对应 view 就近组织。
- 保持 props/emits 类型明确，避免组件通过隐式全局变量或直接修改父状态通信。
- 异步操作必须处理 loading、空数据、失败和重复提交状态。

## TypeScript、Vue 与样式

- TypeScript 使用 strict 模式；保持导入、文件名和路径大小写一致。
- 路径别名：`@/` 指向 `src/`，`~/` 指向项目根目录。
- Vue 组件使用项目现有 Composition API 和 `<script setup lang="ts">` 风格。
- 组件名在模板中使用 PascalCase；`icon-*` 是现有 ESLint 例外。
- 用户可见文本接入 Vue I18n，不在组件中散落不可翻译的业务文案。
- 优先使用 Naive UI 组件、UnoCSS utilities、主题 token 和全局 SCSS 能力。
- 颜色、间距、字号和圆角优先复用设计 token，避免局部硬编码造成主题不一致。
- 页面需要同时适配桌面和移动宽度，至少处理表格溢出、表单列数和操作区换行。
- 动画应服务于状态变化和层级表达，避免无意义的持续动画。

## 安全与可访问性

- 默认使用 Vue 文本插值；未经净化的用户内容禁止传给 `v-html`。
- 必须渲染富文本时使用项目认可的 sanitizer，并测试脚本、事件属性和危险 URL。
- 不把 token、密钥、完整 PII 或敏感响应写入日志、localStorage 或错误提示。
- 上传前端校验只用于体验，不能替代后端的类型、大小和权限校验。
- 外部链接和下载地址按现有安全工具校验，避免 `javascript:`、开放重定向和不可信 iframe。
- 表单控件应有可识别 label，图标按钮应有 tooltip 或可访问名称，键盘焦点不能被隐藏。
- 破坏性操作使用明确确认，并在请求进行中防止重复提交。

## 测试约定

- 测试用户可观察行为，不依赖 Vue 内部实现细节。
- 组件测试覆盖 loading、成功、空状态、失败、权限和关键交互。
- API/store 单测 mock 网络边界，保留被测模块的真实实现。单测不依赖执行顺序、真实后端或开发者本地状态。
- 修复 bug 时添加能在修复前失败的回归测试。
- 跨端业务验收使用隔离的真实后端，核对 UI、请求和持久结果。拦截网络响应的用例只证明交互。记录实际运行的项目、跳过项与原因。`pnpm e2e` 不含真实 Provider 验收，相关场景另用 `pnpm e2e:provider`。受控安装入口按 `playwright.policy.config.ts` 单独验证。
- 对时间、随机值和 Snowflake ID 使用稳定 fixture，不把 ID 转成 number。
- 路由或权限变化至少覆盖可访问与拒绝路径。

## 禁止事项

- 页面中直接调用裸 axios/fetch，绕过统一 request client。
- 使用 `any`、`@ts-ignore` 或关闭 lint 规则掩盖类型问题。
- 手工编辑自动生成路由文件来实现业务需求。
- 把 Snowflake ID 转为 JavaScript number。
- 仅靠前端隐藏实现权限控制。
- 未净化的 `v-html`。
- 重复实现 token、错误处理或字段转换逻辑。
- 硬编码敏感配置、生产 API 地址或不可翻译业务文案。
- 通过更新 snapshot、删除断言或跳过测试掩盖回归。

## Commit

只有用户明确要求时才提交。提交时：

- 按文件名精确 stage，不使用 `git add -A`。
- commit message 使用一句英文 `type(scope): description`，不附加版权消息。
- 署名规则统一见 [贡献指南](https://github.com/aihohu/hohu-admin/blob/main/docs/CONTRIBUTING.md)：维护者提交自己拥有版权的贡献，默认不添加 `Signed-off-by`；外部贡献仍用 `git commit -s`，不得代他人声明授权。
- 不添加 `Co-Authored-By`，不使用 `--no-verify`。
- 不 amend 已 push 的 commit。
