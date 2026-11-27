/**
 * 数据库 Schema 初始化
 * 对应设计方案《八、核心数据模型》：二期最小可用闭环覆盖的表。
 * 全部启用外键约束、唯一约束与状态机需要的字段。
 */
import { createHash } from 'node:crypto';
import { db, dbInfo } from './database.js';

const SCHEMA_VERSION = 4;

export function ensureUserIdColumn() {
  // 兼容性迁移：早期表缺少 employee_id 时补列
  const cols = db.prepare(`PRAGMA table_info(users)`).all().map(c => c.name);
  if (cols.length && !cols.includes('employee_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN employee_id TEXT;`);
  }
}

/** 三期迁移：application_review 由二期 INTEGER 主键结构重建为三期 TEXT 主键结构 */
export function migrateApplicationReviewV3() {
  const exists = db.prepare(`SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='application_review'`).get().c;
  if (!exists) return;
  const info = db.prepare(`PRAGMA table_info(application_review)`).all();
  const pk = info.find(c => c.pk === 1);
  // 二期旧结构为主键 INTEGER（type 为 INTEGER），三期主键为 TEXT
  if (pk && pk.type === 'INTEGER') {
    // 旧表无业务数据（三期上线前为空）才可安全重建
    const cnt = db.prepare('SELECT COUNT(*) c FROM application_review').get().c;
    if (cnt === 0) {
      db.exec(`DROP TABLE application_review`);
      console.log('[migrate] application_review 已重建为三期结构（TEXT 主键）');
    } else {
      console.warn('[migrate] application_review 存在旧数据（%d 条），跳过重建，请手动迁移', cnt);
    }
  }
}

export function initSchema() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS organization (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT,
    type TEXT NOT NULL DEFAULT 'unit',        -- 领导小组/统筹办/业务部门/分公司/班组
    valid INTEGER NOT NULL DEFAULT 1,          -- 有效状态，组织变更保留历史
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS employee (
    id TEXT PRIMARY KEY,                       -- 公司员工唯一编号（不以姓名去重）
    name TEXT NOT NULL,
    org_id TEXT NOT NULL REFERENCES organization(id),
    position TEXT,                             -- 岗位
    status TEXT NOT NULL DEFAULT 'active',     -- active/left
    level TEXT,                                -- 职级
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 系统账号：一期简化，一人一账号，绑定员工
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT,
    roles TEXT NOT NULL DEFAULT '[]',          -- JSON 数组，可兼任多角色
    employee_id TEXT,                          -- 关联员工
    org_id TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 能力标准（当前版本视图，变更走 capability_version）
  CREATE TABLE IF NOT EXISTS capability (
    id TEXT PRIMARY KEY,                       -- 稳定 ID
    code TEXT NOT NULL UNIQUE,                 -- 能力编码（如 SC-07）
    name TEXT NOT NULL,
    department TEXT NOT NULL,                  -- 归口部门
    business_scenario TEXT,                    -- 业务场景
    apply_positions TEXT,                      -- 适用岗位
    specialty TEXT,                            -- 专业
    status TEXT NOT NULL DEFAULT 'draft',      -- draft/auditing/published/disabled
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS capability_version (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_no TEXT NOT NULL,                  -- 例如 V1.0
    grade TEXT NOT NULL,                       -- L1/L2/L3
    grade_name TEXT,                           -- 基础规范/专业独立/复杂集成
    standard TEXT DEFAULT '',                  -- 独立履职标准描述
    prereq TEXT DEFAULT '',                    -- 前置能力
    job_permit TEXT DEFAULT '',                -- 作业许可要求
    assessment_task TEXT DEFAULT '',           -- 考核任务
    score_dimensions TEXT DEFAULT '',          -- 评分维度
    veto_items TEXT DEFAULT '',                -- 关键否决项
    evidence_requirements TEXT DEFAULT '',     -- 证据要求
    valid_years INTEGER DEFAULT 2,             -- 认定有效期（年）
    status TEXT NOT NULL DEFAULT 'draft',      -- draft/auditing/published/disabled
    owner TEXT DEFAULT '',                     -- 标准负责人
    published_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (capability_id, version_no, grade)
  );

  -- 人员能力档案
  CREATE TABLE IF NOT EXISTS employee_capability (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id TEXT NOT NULL REFERENCES employee(id),
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_id INTEGER NOT NULL REFERENCES capability_version(id),
    grade TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'claim',     -- claim自述/mentor推荐/verified已验证/expired已过期
    status TEXT NOT NULL DEFAULT 'pending',   -- pending/verified/expired
    certified_at TEXT,
    valid_until TEXT,
    latest_use TEXT,                          -- 最近应用
    assessment_id INTEGER,                    -- 关联考核
    UNIQUE (employee_id, capability_id, grade, version_id)
  );

  -- 导师资格（每能力一条）
  CREATE TABLE IF NOT EXISTS mentor_qualification (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id TEXT NOT NULL REFERENCES employee(id),
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_id INTEGER NOT NULL REFERENCES capability_version(id),
    teachable_grades TEXT NOT NULL DEFAULT '["L2"]',  -- 可教等级 JSON
    teaching_eval TEXT DEFAULT '',            -- 教学评价
    status TEXT NOT NULL DEFAULT 'pending',   -- pending待核验/verified有效/paused暂停/expired到期
    will INTEGER NOT NULL DEFAULT 1,          -- 本人意愿
    unit_confirmed INTEGER NOT NULL DEFAULT 1, -- 单位资源确认
    reason TEXT DEFAULT '',                   -- 不通过原因
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (employee_id, capability_id, version_id)
  );

  -- 导师供给（个人容量跨所有能力共享）
  CREATE TABLE IF NOT EXISTS mentor_availability (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id TEXT NOT NULL REFERENCES employee(id),
    period_start TEXT, period_end TEXT,       -- 带教时段
    location TEXT DEFAULT 'remote',           -- 地点/远程
    total_slots INTEGER NOT NULL DEFAULT 2,   -- 个人并发名额上限（共享）
    weekly_hours INTEGER DEFAULT 0,           -- 可用工时
    notes TEXT DEFAULT '',
    UNIQUE (employee_id)
  );

  -- 学员需求
  CREATE TABLE IF NOT EXISTS learning_demand (
    id TEXT PRIMARY KEY,                      -- 需求编号
    employee_id TEXT NOT NULL REFERENCES employee(id),
    capability_id TEXT NOT NULL REFERENCES capability(id),
    target_grade TEXT NOT NULL,
    batch TEXT DEFAULT '',                    -- 需求批次
    org_id TEXT NOT NULL,                     -- 申报单位
    current_level TEXT DEFAULT '',            -- 当前水平
    current_evidence TEXT DEFAULT '',         -- 当前证据
    business_reason TEXT DEFAULT '',          -- 业务原因
    need_type TEXT DEFAULT 'job_gap',         -- job_gap关键岗位接续/skill_gap现岗补短板/new_biz新业务储备/cross_reuse跨专业复用
    project_carrier TEXT DEFAULT '',          -- 项目承载
    target_date TEXT,                         -- 期望完成时间
    available_hours INTEGER DEFAULT 0,
    prereq_ok TEXT DEFAULT '',
    position_use TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',     -- draft待申报/unit_pending单位审核/biz_pending业务审核/waiting待匹配/assigned已立项/withdrawn撤回/merged归并
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (employee_id, capability_id, target_grade, batch)
  );

  -- 培养任务
  CREATE TABLE IF NOT EXISTS training_assignment (
    id TEXT PRIMARY KEY,                      -- 任务编号
    demand_id TEXT NOT NULL REFERENCES learning_demand(id),
    mentor_id TEXT NOT NULL REFERENCES employee(id),      -- 主导师
    learner_id TEXT NOT NULL REFERENCES employee(id),     -- 学员
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_id INTEGER NOT NULL REFERENCES capability_version(id),
    grade TEXT NOT NULL,
    start_date TEXT, end_date TEXT,
    materials TEXT DEFAULT '',                -- 学习材料
    practical_task TEXT DEFAULT '',           -- 实战任务
    status TEXT NOT NULL DEFAULT 'pending',   -- pending拟安排/confirmed待确认/in_progress培养中/ready_to_assess待考核/remedial补训/verification待应用验证/completed已完成/cancelled取消
    budget_line TEXT DEFAULT '',              -- 预算行
    baseline TEXT DEFAULT '',                 -- 基线评价
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 任务导师（多导师协同，分工与比例）
  CREATE TABLE IF NOT EXISTS assignment_mentor (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id TEXT NOT NULL REFERENCES training_assignment(id),
    employee_id TEXT NOT NULL REFERENCES employee(id),
    role TEXT DEFAULT 'main',                 -- main主导师/co协同
    share INTEGER NOT NULL DEFAULT 100,       -- 贡献比例 0-100
    UNIQUE (assignment_id, employee_id)
  );

  -- 资源预留（防并发超配）
  CREATE TABLE IF NOT EXISTS resource_reservation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mentor_id TEXT NOT NULL REFERENCES employee(id),
    assignment_id TEXT NOT NULL REFERENCES training_assignment(id),
    start_date TEXT, end_date TEXT,
    hours_used INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',   -- pending确认中/confirmed已确认/released已释放/cancelled已取消
    expire_at TEXT,                           -- 预留有效期
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (mentor_id, assignment_id)
  );

  -- 考核
  CREATE TABLE IF NOT EXISTS assessment (
    id TEXT PRIMARY KEY,                      -- 考核编号
    type TEXT NOT NULL DEFAULT 'assignment',  -- assignment任务考核/direct直接认定
    assignment_id TEXT REFERENCES training_assignment(id),
    employee_id TEXT NOT NULL REFERENCES employee(id),
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_id INTEGER NOT NULL REFERENCES capability_version(id),
    grade TEXT NOT NULL,
    assessor_id TEXT NOT NULL REFERENCES employee(id),   -- 考核人（独立）
    scores TEXT DEFAULT '[]',                 -- 评分项 JSON
    total_score REAL DEFAULT 0,
    passed INTEGER NOT NULL DEFAULT 0,        -- 0未达1达标
    veto_failed INTEGER NOT NULL DEFAULT 0,   -- 关键否决项是否不通过
    conclusion TEXT DEFAULT '',               -- 结论/评语
    review_status TEXT NOT NULL DEFAULT 'pending',  -- pending待复核/reviewed已复核/corrected已更正
    status TEXT NOT NULL DEFAULT 'draft',     -- draft/submitted/approved/revoked
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 证据文件
  CREATE TABLE IF NOT EXISTS evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_type TEXT NOT NULL,                -- assignment/assessment/application/knowledge/claim
    object_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER DEFAULT 0,
    mime TEXT DEFAULT '',
    checksum TEXT DEFAULT '',
    uploaded_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 岗位应用复评（三期：pending→confirmed/extension/reassess，绑定培养任务闭环）
  CREATE TABLE IF NOT EXISTS application_review (
    id TEXT PRIMARY KEY,                      -- 复评编码（AR-YYYYMMDD-xxx）
    employee_id TEXT NOT NULL REFERENCES employee(id),
    capability_id TEXT NOT NULL REFERENCES capability(id),
    version_id INTEGER NOT NULL REFERENCES capability_version(id),
    grade TEXT NOT NULL,
    project TEXT DEFAULT '',                  -- 应用项目
    evidence_desc TEXT DEFAULT '',            -- 独立作业证据
    assignment_id TEXT,                       -- 绑定的培养任务（verification 闭环到 completed）
    result TEXT DEFAULT '',                   -- confirmed/extension/reassess（审核决策）
    reviewer_id TEXT,
    reviewed_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending',   -- pending/confirmed/extension/reassess
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_app_review_task ON application_review(assignment_id);
  CREATE INDEX IF NOT EXISTS idx_app_review_emp ON application_review(employee_id);

  -- 工作流事件 / 审计日志
  CREATE TABLE IF NOT EXISTS workflow_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_type TEXT NOT NULL,
    object_id TEXT NOT NULL,
    action TEXT NOT NULL,                     -- 如 submit/approve/reject/confirm/revoke
    operator_id TEXT,
    from_status TEXT,
    to_status TEXT,
    reason TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- ============ 三期：知识成果（方案1.3 成果单元） ============
  CREATE TABLE IF NOT EXISTS knowledge_asset (
    id TEXT PRIMARY KEY,                      -- 成果编码
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'guide',       -- guide指导书/checklist检查表/course课件/case案例/ppt/tool工具
    capability_id TEXT REFERENCES capability(id),
    version_id INTEGER REFERENCES capability_version(id),
    grade TEXT DEFAULT '',                    -- 适用等级
    author_id TEXT REFERENCES employee(id),
    reviewer_id TEXT REFERENCES employee(id),
    scope TEXT DEFAULT '',                    -- 适用范围
    summary TEXT DEFAULT '',
    file_name TEXT DEFAULT '',                -- 附件名
    status TEXT NOT NULL DEFAULT 'draft',     -- draft草稿/prof_review专业审核/trial试用/published发布/revised修订/disabled停用
    version_no TEXT DEFAULT 'V1',             -- 成果版本
    trial_evidence TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    published_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_knowledge_status ON knowledge_asset(status);

  -- ============ 三期：激励政策 ============
  CREATE TABLE IF NOT EXISTS incentive_policy (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,                -- 政策编码
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'grant',       -- grant培养激励/mentor导师带教/apply应用贡献/knowledge成果贡献
    calc_rule TEXT DEFAULT '',                -- 测算规则说明
    amount REAL NOT NULL DEFAULT 0,           -- 单次标准金额
    unit TEXT NOT NULL DEFAULT '元',          -- 金额单位
    budget REAL NOT NULL DEFAULT 0,           -- 预算总额
    status TEXT NOT NULL DEFAULT 'draft',     -- draft待发布/published生效/disabled停用
    effective_from TEXT, effective_to TEXT,
    owner TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- ============ 三期：激励测算与发放 ============
  CREATE TABLE IF NOT EXISTS incentive_claim (
    id TEXT PRIMARY KEY,                      -- 激励编号
    policy_id INTEGER NOT NULL REFERENCES incentive_policy(id),
    employee_id TEXT NOT NULL REFERENCES employee(id),
    source_type TEXT NOT NULL DEFAULT 'assessment',  -- assessment考核/app_review应用复评/knowledge成果/mentor导师带教
    source_id TEXT,                           -- 关联对象（考核单/应用复评/成果）
    amount REAL NOT NULL DEFAULT 0,           -- 测算金额
    calc_detail TEXT DEFAULT '',              -- 测算依据
    status TEXT NOT NULL DEFAULT 'pending',   -- pending待测算/estimated已测算/sent待审核/approved已批准/rejected已驳回/paid已发放/reversed冲正
    reviewed_by TEXT,
    reviewed_at TEXT,
    payment_batch TEXT DEFAULT '',            -- 发放批次
    external_ref TEXT DEFAULT '',             -- 外部支付回执单号
    duplicate_of TEXT DEFAULT '',             -- 幂等：重复来源指向首次记录
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_claim_source ON incentive_claim(source_type, source_id);
  CREATE INDEX IF NOT EXISTS idx_claim_emp ON incentive_claim(employee_id);

  CREATE INDEX IF NOT EXISTS idx_workflow_event_obj ON workflow_event(object_type, object_id);
  CREATE INDEX IF NOT EXISTS idx_ec_employee ON employee_capability(employee_id);
  CREATE INDEX IF NOT EXISTS idx_assignment_learner ON training_assignment(learner_id);
  CREATE INDEX IF NOT EXISTS idx_assignment_mentor ON training_assignment(mentor_id);
  CREATE INDEX IF NOT EXISTS idx_demand_status ON learning_demand(status);
  CREATE INDEX IF NOT EXISTS idx_assessment_employee ON assessment(employee_id);

  -- ============ 业务审批流（通用，可挂接任务/需求/考核/版本等单据） ============
  CREATE TABLE IF NOT EXISTS approval_flow (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_type TEXT NOT NULL,                 -- assignment培养任务/learning_demand需求/assessment考核/capability_version能力版本
    object_id TEXT NOT NULL,                   -- 单据编号（TA2026-.../D2026-.../AS.../C0X 版本号）
    title TEXT DEFAULT '',                     -- 流程标题（如"培养任务立项审批"）
    creator_id TEXT NOT NULL REFERENCES employee(id),  -- 发起人（单据业务负责人）
    current_step INTEGER NOT NULL DEFAULT 1,   -- 当前待审批步骤序号（从1起）
    status TEXT NOT NULL DEFAULT 'running',    -- running进行中/approved全部通过/rejected已驳回/cancelled已取消/withdrawn已撤回
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_flow_creator ON approval_flow(creator_id);
  CREATE INDEX IF NOT EXISTS idx_flow_status ON approval_flow(status);
  -- 同一单据同一时刻只有一条进行中的审批流；历史流（已通过/驳回/撤回）可并存留痕
  CREATE UNIQUE INDEX IF NOT EXISTS uq_flow_active ON approval_flow(object_type, object_id) WHERE status='running';

  CREATE TABLE IF NOT EXISTS approval_node (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER NOT NULL REFERENCES approval_flow(id),
    step_no INTEGER NOT NULL,                 -- 步骤序号 1..N
    approver_id TEXT NOT NULL REFERENCES employee(id),  -- 审批人
    role_label TEXT DEFAULT '',               -- 节点角色（如"单位负责人""统筹办"）
    status TEXT NOT NULL DEFAULT 'pending',   -- pending待审批/approved已通过/rejected已驳回/skipped已跳转
    comment TEXT DEFAULT '',                  -- 审批意见
    decided_at TEXT,
    UNIQUE (flow_id, step_no)
  );
  CREATE INDEX IF NOT EXISTS idx_node_approver ON approval_node(approver_id, status);
  CREATE INDEX IF NOT EXISTS idx_node_flow ON approval_node(flow_id, step_no);
  `);

  ensureUserIdColumn();

  db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)').run();
  const row = db.prepare('SELECT value FROM meta WHERE key=?').get('schema_version');
  if (row === undefined) {
    db.prepare('INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)').run('schema_version', String(SCHEMA_VERSION));
  } else if (Number(row.value) < SCHEMA_VERSION) {
    db.prepare('INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)').run('schema_version', String(SCHEMA_VERSION));
  }
}

/** 简化的口令哈希（备注：正式环境应使用 bcrypt/argon2） */
export function hashPassword(raw) {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * 初始化（幂等）
 * @param {object} opts { seed: boolean } 是否写入种子数据
 */
export async function initDb(opts = {}) {
  initSchema();
  if (opts.seed) {
    const { seed } = await import('./seed.js');  // 动态导入避免循环依赖
    seed();
  }
}

export function initSchemaWithMigrations() {
  migrateApplicationReviewV3();
  initSchema();
}

// 允许直接运行：node src/db/schema.js
if (process.argv[1] && process.argv[1].endsWith('db/schema.js')) {
  initSchema();
  console.log('Schema 初始化完成:', dbInfo.path);
  const row = db.prepare('SELECT value FROM meta WHERE key=?').get('schema_version');
  console.log('Schema 版本:', row?.value);
}
