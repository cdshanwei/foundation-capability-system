# 根基能力建设与人才培养系统（二期 + 三期应用激励闭环）

面向《公司根基能力建设与人才培养系统详细设计方案（讨论稿V1.0）》的**二期最小可用闭环 + 三期应用与激励闭环**实现：独立 Web 业务系统 + SQLite 存储，跑通「能力目录 → 导师匹配 → 培养任务 → 独立考核 → 岗位应用复评 → 知识成果沉淀 → 激励发放」完整业务闭环。

## 快速开始

```bash
# 依赖安装（Node ≥ 22，使用内置 node:sqlite）
npm install

# 启动（默认端口 3900；本机 3000 可能被 DSH web profile 占用，故默认改用 3900）
node --no-warnings src/server.js
# 或指定端口
PORT=8080 node --no-warnings src/server.js
```

浏览器打开：<http://localhost:3900>

首次启动自动初始化 SQLite 数据库（`data/foundation.db`）并写入种子数据；删除该文件后重启即重置。

## 测试账号

| 账号 | 密码 | 角色 |
|---|---|---|
| admin | admin123 | 系统管理员（system_admin） |
| coord | admin123 | 统筹办（coordinator） |
| biz-a | admin123 | 业务部门（business） |
| branch-a | admin123 | 分公司负责人（branch_head） |
| unit-admin-a / unit-admin-b | admin123 | 单位管理员（unit_admin） |
| mentor | admin123 | 导师（mentor） |
| learner | admin123 | 学员（learner） |
| assessor | admin123 | 独立考核人（assessor） |
| hr | admin123 | 人力资源（hr） |

## 冒烟测试

```bash
node scripts/smoke.js            # 需服务器在 3900 运行
# 或一键：起服务 → 清库 → 冒烟 → 清理
bash scripts/run-e2e.sh
```

覆盖（对应方案 13 条验收场景）：登录与角色、能力版本发布门槛(draft→auditing→published)、无能力证明导师入库被拒、匹配返回可解释理由与未满足条件、培养任务立项锁定已发布版本、**并发容量控制**（容量跨能力共享、事务内复查防超配）、需求去重、一票否决判定、主导师回避、考核通过写回能力档案、待应用验证状态、**知识成果状态机（draft→专业审核→试用→发布）**、**岗位应用复评闭环（应用验证通过任务才 completed）**、**激励幂等（同一来源不重复支付）+ 送审/批准/发放/冲正流水线**、**八项管理指标**、Excel 导入导出、**业务审批流**（多级顺序审批/发起人回避/跳级拦截/终端通过自动推进业务状态/撤回/驳回回退/审计留痕）。

## 业务闭环与页面

| 页面 | 说明 |
|---|---|
| 工作台 | 汇总卡片 + 六个关键问题读数 + 最近动态 |
| 能力目录 | 能力体系（SC/C 码）+ 标准版本管理（草稿→审核→发布）、新增修订版 |
| 导师管理 | 导师入库申请（须已认定对应能力）、审核、容量展示 |
| 培养需求 | 员工能力差距申报 → 单位审核 → 业务审核 → 待匹配 |
| 导师匹配 | 待匹配需求一键运行匹配引擎：硬性筛选 + 可解释理由 + 容量/回避校验 + 可指派 |
| 培养任务 | 立项（锁定已发布版本）→ 三方确认 → 培养 → 送考 → 考核 → 应用验证状态机推进 |
| 独立考核 | 独立考核人评分（回避校验 + 一票否决 + 总分判定 + 复核）、发起考核 |
| 能力档案 | 按员工查看能力认定记录（来源/等级/有效期/状态） |
| **审批中心** | **我的待审批 + 我发起的**；待办一键「去审批」直达详情（支持/驳回带意见）、发起人可撤回、流程链节点可视化（状态徽章/意见/时间），工作台待办横幅提醒 |
| 统计看板 | 六问题读数 + 需求/任务/能力/档案状态分布 |
| 知识成果 | 成果单元（指导书/检查表/课件/案例）创建 → 专业审核 → 试用 → 发布，沉淀专家经验 |
| 应用复评 | 岗位应用证据登记 → 复评确认（通过则任务闭环 completed）→ 归档最近应用 |
| 激励预算 | 政策（培养/带教/应用/成果）+ 激励测算（幂等）→ 审核 → 发放 → 冲正 |
| 管理指标 | 八项管理指标卡（能力缺口/导师覆盖/匹配率/首考通过/应用验证/培养效果/成果复用/接续覆盖）|
| **系统管理** | | 
| 组织管理 | 组织树可视化（领导小组/统筹办/业务部门/分公司/职能部门/班组），新增/改名/调上级/停用（软删留痕），展示各组织在职人数 |
| 员工管理 | 员工台账（按组织/关键词筛选）、单个新增/编辑（组织/岗位/职级）、办理离职（保留历史 + 连带停用账号）；**批量导入**（仅系统管理员：下载模板 → 上传 Excel → 结果明细，重复/缺字段/坏组织自动跳过并提示） |
| 账号管理 | 账号列表（绑定员工/角色/状态）、新建账号（一人一账号绑定员工）、重置密码、分配角色（可兼任）、启停（内置 admin 不可停用） |

## 核心 API（对齐方案 9.2 接口设计要点）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/login` | 登录获取 token（Bearer） |
| GET | `/api/capabilities` | 能力目录列表（含已发布版本） |
| POST | `/api/capabilities/:id/versions` | 新增标准版本（草稿） |
| POST | `/api/capabilities/versions/:vid/transition` | 版本状态流转（auditing/published/disabled） |
| GET | `/api/demands/:id/match` | 导师匹配引擎（分 `candidates`/`rejected`/`no_mentor_reason`） |
| POST | `/api/assignments` | 立项（锁定已发布版本、校验需求状态） |
| POST | `/api/assignments/:id/confirm` | **三方确认，事务内复查容量防并发超配** |
| POST | `/api/assignments/:id/transition` | 任务状态机推进（含补训/应用验证） |
| POST | `/api/assessments` | 创建考核单（回避校验：主导师不可任主考） |
| POST | `/api/assessments/:id/submit` | **提交评分：一票否决 + 总分判定 + 档案写回** |
| GET | `/api/employees/:id/capabilities` | 员工能力档案 |
| GET | `/api/dashboard` | 六问题读数 + 状态分布 |
| GET | `/api/import/export/capabilities` | 能力目录导出 Excel |
| POST | `/api/import/employees` | 员工 Excel 导入 |
| **三期** | | |
| GET/POST | `/api/knowledge` | 知识成果列表 / 新建（草稿） |
| POST | `/api/knowledge/:id/transition` | 成果状态流转（审核中/试用/发布/停用） |
| POST | `/api/knowledge/:id/review` | 专业审核（通过→试用 / 退回草稿） |
| GET/POST | `/api/applications` | 应用复评列表 / 登记应用验证（绑定任务） |
| POST | `/api/applications/:id/review` | 复评决策（confirmed / extension / reassess，联动任务闭环） |
| GET/POST | `/api/incentives/policies` | 激励政策列表 / 新建 |
| POST | `/api/incentives/policies/:id/transition` | 政策发布/停用 |
| POST | `/api/incentives/claims/estimate` | **激励测算（幂等防重复支付）** |
| POST | `/api/incentives/claims/:id/send` | 送审（estimated→sent） |
| POST | `/api/incentives/claims/:id/review` | 审核（sent→approved/rejected） |
| POST | `/api/incentives/claims/:id/paid` | 登记发放（approved→paid，批次+外部回执） |
| POST | `/api/incentives/claims/:id/reverse` | 冲正（paid→reversed，保留审计） |
| GET | `/api/metrics` | 八项管理指标 |
| **系统管理**（仅 system_admin / hr / coordinator） | | |
| GET | `/api/orgs`、`/api/orgs/tree` | 组织列表（含在职人数）/ 组织树 |
| POST | `/api/orgs` | 新增组织（类型：leading/coord/department/branch/support/unit/team，可指定上级） |
| PUT | `/api/orgs/:id` | 组织改名 / 调整上级 / 改类型 |
| DELETE | `/api/orgs/:id` | 停用组织（软删；有下级或在职员工则拒绝） |
| POST | `/api/employees` | 新增员工（编号唯一、须属有效组织） |
| PUT | `/api/employees/:id` | 编辑员工（组织/岗位/职级） |
| DELETE | `/api/employees/:id` | 办理离职（软删保留历史 + 连带停用绑定账号） |
| GET | `/api/employees?orgId=&kw=` | 员工列表（按组织/关键词筛选） |
| GET/POST | `/api/users` | 账号列表（含绑定员工/组织）/ 新建账号 |
| GET | `/api/users/roles` | 角色清单（10 种角色中文名） |
| POST | `/api/users/:id/reset-password` | 重置密码（新密码可即时登录） |
| PUT | `/api/users/:id/roles` | 分配角色（JSON 数组，可兼任） |
| PUT | `/api/users/:id/active` | 启停账号（停用后不可登录；admin 不可停用） |
| GET | `/api/import/template/employees` | 下载员工批量导入模板（含「填写说明」sheet 与有效组织清单） |
| POST | `/api/import/employees` | **员工批量导入（仅 system_admin）**：上传 xlsx，返回 created/skipped（重复/缺字段/坏组织明细） |
| **业务审批流**（全单据挂接：任务 / 需求 / 考核 / 能力版本） | | |
| POST | `/api/approvals` | 发起审批流（body：`{objectType, objectId, title, approvers:[{employeeId, roleLabel}]}`；发起人回避、同单据仅一活流） |
| GET | `/api/approvals?objectType=&objectId=` | 按单据查审批流（历史留痕，含节点链与关联单据信息） |
| GET | `/api/approvals/todos` | 我的待审批（当前节点指派给我的 pending 节点） |
| GET | `/api/approvals/mine` | 我发起的审批流 |
| GET | `/api/approvals/:id` | 流程详情（发起人/状态/结束时间/节点链：审批人/角色/状态/意见/时间） |
| POST | `/api/approvals/nodes/:nodeId/decide` | 审批操作 `{decision:'approve'|'reject', comment}`（双重校验：当前步 + 指派本人） |
| POST | `/api/approvals/:id/withdraw` | 发起人撤回（进行中流程 → withdrawn，节点标记 skipped） |

## 关键设计决策

- **存储**：Node 22 内置 `node:sqlite`（DatabaseSync），零原生编译依赖（better-sqlite3 需 GLIBC 2.29，本机 2.28 安装失败）；`withTransaction`(`BEGIN IMMEDIATE`) 保障容量预留等写入的原子性。
- **容量语义**：`resource_reservation` confirmed 预留占用容量，容量在导师所有能力间共享（不累加）；确认在事务内复查，排斥自身任务支持幂等。
- **状态机**：任务 `pending → confirmed → in_progress → ready_to_assess → verification → completed`（含 `remedial` 补训回环）；禁止手工跳转。知识成果 `draft → prof_review → trial → published`（`reviewKnowledge` 完成专业审核），应用复评 `pending → confirmed/extension/reassess`，激励 `estimated → sent → approved/rejected → paid → reversed`。
- **考核判定**：否决项计 0 直接不达标（一票否决），与总分达标与否无关；达标写入 `employee_capability`（verified）。
- **版本锁定**：立项时锁定已发布标准版本，后续标准升级不影响在途任务。
- **应用闭环**：考核通过但无应用证据 → 任务停 `verification`；登记应用验证并复评 `confirmed` 后任务才 `completed`（不自动完成全过程）。
- **激励幂等**：同一 `source_type+source_id` 只允许一条有效激励，重复提交返回既有记录 `duplicate:true`，配合「冲正后再重算」形成防重复支付闭环；未发布政策不可测算。
- **系统管理**：组织/员工/账号三套后台管理均为软变更（`valid=0`/`status=left`/`active=0` 保留历史与审计），不物理删除；组织停用前置校验（有下级或在职员工拒绝）；员工一人一账号（绑定唯一）；所有管理操作写入 `workflow_event` 审计日志；账号/组织接口仅 `system_admin/hr/coordinator`、**员工批量导入仅 `system_admin`**（权限矩阵见上，冒烟覆盖学员/人力越权 403）。
- **业务审批流**：多级顺序审批（`approval_flow` 主表 + `approval_node` 节点链，step_no 严格递增）；一单据一活流（部分唯一索引 `WHERE status='running'`，撤回后可按同一单据重发，历史流完整留存留痕）；发起人回避（不能同时作为审批人）；审批双重校验（`step_no==current_step` 且 `approver_id==operatorId`，跳级/代批/非本人 400）；**末节点通过才联动业务状态**（任务 `pending→confirmed` 并确认预留、需求 `biz_pending/unit_checked→waiting`、考核复评 `pending→reviewed`、能力版本 `auditing→published`；驳回一律回退源头状态）；每次操作写 `approval_flow` 审计事件（submit/approve/approve_finish/reject/withdraw）。
- **角色化界面**：侧栏 17 个菜单按登录人角色过滤渲染（`roles` 白名单，缺省=登录可见，`system_admin` 恒全量），无权限菜单不渲染、直达路由被护栏拦截；页面内操作按钮同步按角色收敛（如培养需求的审核/匹配按钮、员工行的编辑/离职按钮），前端隐藏 + 后端 403 双保险。角色矩阵见「角色与菜单」。
- **表单体验**：全局输入/下拉/多行文本框加大 padding（10px 12px）与字号（13.5px），弹窗宽度 620→680（大表单 860→900），筛选栏同规格，下拉框加箭头指示，适配中文填写友好。

## 角色与菜单可见性

| 菜单 | 可见角色 |
|---|---|
| 工作台 / 能力目录 / 导师管理 / 培养需求 / 能力档案 / 统计看板 / 管理指标 | 全部登录用户 |
| 导师匹配 | system_admin / coordinator / unit_admin / branch_head |
| 培养任务 | 上述 + mentor |
| 独立考核 | 上述 + assessor |
| 审批中心 | system_admin / coordinator / unit_admin / branch_head / mentor / assessor / hr / business / finance（全部业务角色） |
| 知识成果 | system_admin / coordinator / business / unit_admin / branch_head / mentor |
| 应用复评 | 上述 + learner |
| 激励预算 | system_admin / coordinator / unit_admin / hr / finance |
| 组织管理 / 账号管理 | system_admin / coordinator / hr |
| 员工管理 | system_admin / coordinator / hr / unit_admin（unit_admin 仅可新增，编辑/离职仅前三）；**批量导入仅 system_admin** |

## 目录结构

```
src/
  db/        database.js（node:sqlite + withTransaction）schema.js（18 实体 + 三期扩展 + 审批流）seed.js（二期+三期种子）
  routes/    api.js（REST 全路由，含三期 knowledge/applications/incentives/metrics、系统管理 orgs/users/employees、审批流 approvals）
  services/  auth / capabilities / demands / matching / assignments / assessments / dashboard / excel / phase3（三期）/ admin（系统管理）/ approvals（审批流）
public/
  index.html  css/app.css  js/app.js（SPA 前端 17 页：二期 9 + 三期 4 + 系统管理 3 + 审批中心 1）
scripts/
  smoke.js    端到端冒烟（226 项断言：二期+三期+系统管理+审批流）
  run-e2e.sh  一键验证
data/          SQLite 数据文件（运行时生成）
```

## 与方案的对应关系

- 数据模型：方案八「整体数据架构」约 18 个实体取二期子集 + **三期扩展**：`knowledge_asset`（成果单元，方案1.3）、`incentive_policy`/`incentive_claim`（激励测算与发放，方案三业务对象）、`application_review`（岗位应用复评闭环）；系统管理复用二期既有 `organization`/`employee`/`users` 三实体（无需建新表）；**审批流扩展** `approval_flow`/`approval_node`（方案 9.2 流程审批的通用支撑，挂接四类单据）。
- 接口设计：见上表与方案 9.2 的 POST `/capabilities/{id}/versions`、`/assignments/{id}/confirm`、`/assessments/{id}/submit` 三处接口要点；三期对齐「激励事项待测算/待审核/已批准/待发放/已发放/冲正」状态流程。
- 验收场景：冒烟测试逐一对应方案 13 条验收（并发容量、一票否决、需求去重、回避规则、状态机、可解释匹配、**通过考核无应用证据标记待验证**、**同一奖励重复提交不重复生成支付**等）。

## 已知边界

- 评价中心（360°）与报表多维分析（方案四期）未纳入本阶段。
- 组织管理为单层树维护（新增/改名/调上级/停用），未做组织合并历史追溯视图；组织树展示全量组织（含已停用灰显）。
- 员工 Excel 批量导入仅支持「新增」（已存在编号跳过），批量编辑/批量离职建议走接口或页面逐个操作。
- 审批流为通用顺序审批（发起时手工配置审批人链与角色标签），暂未预置按组织/角色的自动路由模板（可按部门负责人→统筹办规则升级）；同一员工充当多节点审批人会被拒绝（发起即 400）。
- 账号重置密码不出具临时密码单（无邮件/短信通道），由管理员线下告知新密码。
- 激励发放为「登记批次+外部回执」的台账模式，未对接实际支付系统（由财务线下回传单号）。
- 知识成果暂未与培养任务教材引用打通（成果可关联能力/版本，任务侧引用待四期）。
