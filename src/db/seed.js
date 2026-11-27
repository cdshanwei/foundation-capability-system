/**
 * 种子数据：组织、员工、账号、能力目录、导师资格、需求示例。
 * 用于让二期最小闭环在首次启动即可演示。
 */
import { db, withTransaction } from './database.js';
import { hashPassword } from './schema.js';

const now = () => new Date().toISOString();

export function seed() {
  const org = db.prepare('SELECT COUNT(*) c FROM organization').get().c;
  if (org > 0) return; // 已种子化，跳过

  const body = () => {
    // ---------- 组织架构 ----------
    const orgStmt = db.prepare('INSERT INTO organization (id,name,parent_id,type) VALUES (?,?,?,?)');
    orgStmt.run('LEAD', '领导小组', null, 'leading');
    orgStmt.run('COORD', '统筹办公室', 'LEAD', 'coord');
    orgStmt.run('BIZ-A', '业务一部（项目交付）', 'LEAD', 'department');
    orgStmt.run('BIZ-B', '业务二部（方案设计）', 'LEAD', 'department');
    orgStmt.run('BIZ-C', '业务三部（运维支撑）', 'LEAD', 'department');
    orgStmt.run('BR-A1', '分公司A（交付一部）', 'BIZ-A', 'branch');
    orgStmt.run('BR-A2', '分公司A（交付二部）', 'BIZ-A', 'branch');
    orgStmt.run('BR-B1', '分公司B（设计一部）', 'BIZ-B', 'branch');
    orgStmt.run('BR-C1', '分公司C（运维一部）', 'BIZ-C', 'branch');
    orgStmt.run('HR', '人力资源部', 'LEAD', 'support');
    orgStmt.run('FIN', '财务部', 'LEAD', 'support');
    orgStmt.run('ADMIN', '系统管理科', 'LEAD', 'support');

    // ---------- 员工 ----------
    const empStmt = db.prepare('INSERT INTO employee (id,name,org_id,position,level) VALUES (?,?,?,?,?)');
    // 管理员/统筹
    empStmt.run('E0001', '系统管理员', 'ADMIN', '系统管理员', 'M3');
    empStmt.run('E0010', '统筹办张主任', 'COORD', '统筹办主任', 'M4');
    // 业务部门领导
    empStmt.run('E0020', '一部王总', 'BIZ-A', '业务一部负责人', 'M5');
    empStmt.run('E0030', '二部李总', 'BIZ-B', '业务二部负责人', 'M5');
    empStmt.run('E0040', '三部赵总', 'BIZ-C', '业务三部负责人', 'M5');
    // 分公司领导/管理员
    empStmt.run('E0050', '分公司A刘总', 'BR-A1', '分公司A负责人', 'M4');
    empStmt.run('E0051', 'A部管理员', 'BR-A1', '单位管理员', 'P3');
    empStmt.run('E0060', '分公司B陈总', 'BR-B1', '分公司B负责人', 'M4');
    empStmt.run('E0061', 'B部管理员', 'BR-B1', '单位管理员', 'P3');
    // 导师（业务骨干）
    empStmt.run('E0101', '张建国', 'BR-A1', '高级项目负责人', 'P6');
    empStmt.run('E0102', '王海燕', 'BR-A1', '资深售前顾问', 'P6');
    empStmt.run('E0103', '李卫东', 'BR-B1', '高级方案设计师', 'P6');
    empStmt.run('E0104', '陈晓峰', 'BR-C1', '运维高级专家', 'P6');
    // 学员（有需求）
    empStmt.run('E0201', '周晓明', 'BR-A2', '项目助理', 'P2');
    empStmt.run('E0202', '吴倩', 'BR-A2', '售前助理', 'P2');
    empStmt.run('E0203', '郑宇', 'BR-B1', '设计助理', 'P2');
    empStmt.run('E0204', '孙丽娜', 'BR-C1', '运维工程师', 'P3');
    empStmt.run('E0205', '马超', 'BR-A1', '交付工程师', 'P3');
    // 考核人（独立）
    empStmt.run('E0301', '独立考核人高工', 'BIZ-A', '考核专员', 'P6');
    empStmt.run('E0302', '独立考核人何工', 'BIZ-B', '考核专员', 'P6');
    // 知识审核
    empStmt.run('E0401', '知识审核杨工', 'BIZ-C', '技术审核专员', 'P5');

    // ---------- 系统账号（默认密码见 README） ----------
    const userStmt = db.prepare(
      'INSERT INTO users (username,password_hash,display_name,roles,employee_id,org_id) VALUES (?,?,?,?,?,?)'
    );
    const PWD = hashPassword('admin123');
    userStmt.run('admin', PWD, '系统管理员', '["system_admin"]', 'E0001', 'ADMIN');
    userStmt.run('coord', PWD, '统筹办张主任', '["coordinator"]', 'E0010', 'COORD');
    userStmt.run('biz-a', PWD, '一部王总', '["business"]', 'E0020', 'BIZ-A');
    userStmt.run('branch-a', PWD, '分公司A刘总', '["branch_head"]', 'E0050', 'BR-A1');
    userStmt.run('unit-admin-a', PWD, 'A部管理员', '["unit_admin"]', 'E0051', 'BR-A1');
    userStmt.run('unit-admin-b', PWD, 'B部管理员', '["unit_admin"]', 'E0061', 'BR-B1');
    userStmt.run('mentor', PWD, '张建国（导师）', '["mentor"]', 'E0101', 'BR-A1');
    userStmt.run('learner', PWD, '周晓明（学员）', '["learner"]', 'E0201', 'BR-A2');
    userStmt.run('assessor', PWD, '考核人高工', '["assessor"]', 'E0301', 'BIZ-A');
    userStmt.run('hr', PWD, '人力资源', '["hr"]', 'E0001', 'HR');

    // ---------- 能力目录（参考设计：SC-07 招标文件解读） ----------
    const capStmt = db.prepare(
      'INSERT INTO capability (id,code,name,department,business_scenario,apply_positions,specialty,status) VALUES (?,?,?,?,?,?,?,?)'
    );
    capStmt.run('C01', 'SC-07', '招标文件解读', '业务一部', '独立完成某类型项目招标文件解读并形成无关键遗漏的响应清单', '项目经理、售前顾问', '项目交付', 'published');
    capStmt.run('C02', 'SC-03', '系统集成方案设计', '业务二部', '独立完成系统集成方案架构与接口设计', '方案设计师', '方案设计', 'published');
    capStmt.run('C03', 'SC-11', '网络运维故障处理', '业务三部', '独立定位并处置常见网络故障，形成处理报告', '运维工程师', '运维支撑', 'published');
    capStmt.run('C04', 'SC-12', '客户需求调研引导', '业务一部', '独立开展客户需求调研并输出需求规格', '售前顾问', '项目交付', 'draft');

    // ---------- 能力版本（L1/L2/L3） ----------
    const capVerStmt = db.prepare(
      `INSERT INTO capability_version
       (capability_id,version_no,grade,grade_name,standard,prereq,job_permit,assessment_task,score_dimensions,veto_items,evidence_requirements,valid_years,status,owner,published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    const pub = now();
    // SC-07 L1/L2/L3
    capVerStmt.run('C01', 'V1.0', 'L1', '基础规范', '能按模板完成招标文件关键条款摘录，无关键遗漏', '无', '无', '完成一次招标文件条款摘录', '完整性40/准确性30/时效20/规范10', '遗漏关键资格条件、否决条款', '摘录表+复核记录', 2, 'published', '一部王总', pub);
    capVerStmt.run('C01', 'V1.0', 'L2', '专业独立', '独立完成招标文件解读并形成无关键遗漏的响应清单，识别风险点', 'SC-07 L1', '无', '独立完成一个真实项目招标解读及响应清单', '完整性30/准确性30/风险识别25/沟通15', '关键否决项未识别、响应清单关键遗漏', '响应清单+项目应用记录', 2, 'published', '一部王总', pub);
    capVerStmt.run('C01', 'V1.0', 'L3', '复杂集成', '负责复杂度高的招标解读，组织多人协同并形成决策建议', 'SC-07 L2', 'P5以上', '主持复杂招标解读与评审', '完整性25/组织25/决策25/风险25', '关键决策无依据', '决策记录+评审材料', 2, 'draft', '一部王总', null);
    // SC-03
    capVerStmt.run('C02', 'V1.0', 'L1', '基础规范', '能按规范完成单一模块方案编写', '无', '无', '完成一模块方案', '完整性40/准确性40/规范20', '方案存在明显技术错误', '方案文档+评审意见', 2, 'published', '二部李总', pub);
    capVerStmt.run('C02', 'V1.0', 'L2', '专业独立', '独立完成系统集成方案架构与接口设计', 'SC-03 L1', '无', '独立完成一个集成项目方案', '完整性30/架构30/接口20/成本20', '接口设计关键遗漏', '方案+应用记录', 2, 'published', '二部李总', pub);
    // SC-11
    capVerStmt.run('C03', 'V1.0', 'L1', '基础规范', '能按流程完成基础故障受理与升级', '无', '无', '完成故障受理工单3张', '流程40/记录30/响应30', '漏报重大故障', '工单记录', 2, 'published', '三部赵总', pub);
    capVerStmt.run('C03', 'V1.0', 'L2', '专业独立', '独立定位并处置常见网络故障，形成处理报告', 'SC-11 L1', '无', '独立处置故障5例并出报告', '定位30/处置30/报告20/预防20', '同类故障两次升级', '处理报告+巡检记录', 2, 'published', '三部赵总', pub);

    // ---------- 员工能力档案 ----------
    const ecStmt = db.prepare(
      'INSERT INTO employee_capability (employee_id,capability_id,version_id,grade,source,status,certified_at,valid_until) VALUES (?,?,?,?,?,?,?,?)'
    );
    const v1 = db.prepare("SELECT id FROM capability_version WHERE capability_id=? AND grade=?").get('C01', 'L2');
    const v3 = db.prepare("SELECT id FROM capability_version WHERE capability_id=? AND grade=?").get('C03', 'L2');
    ecStmt.run('E0101', 'C01', v1.id, 'L2', 'verified', 'verified', pub, '2028-11-26');
    ecStmt.run('E0103', 'C02', db.prepare("SELECT id FROM capability_version WHERE capability_id=? AND grade=?").get('C02', 'L2').id, 'L2', 'verified', 'verified', pub, '2028-11-26');
    ecStmt.run('E0104', 'C03', v3.id, 'L2', 'verified', 'verified', pub, '2028-11-26');
    ecStmt.run('E0102', 'C01', v1.id, 'L2', 'verified', 'verified', pub, '2028-11-26');

    // ---------- 导师资格 ----------
    const mqStmt = db.prepare(
      'INSERT INTO mentor_qualification (employee_id,capability_id,version_id,teachable_grades,teaching_eval,status,will,unit_confirmed) VALUES (?,?,?,?,?,?,?,?)'
    );
    mqStmt.run('E0101', 'C01', v1.id, '["L1","L2"]', '教学评价A', 'verified', 1, 1);
    mqStmt.run('E0102', 'C01', v1.id, '["L1"]', '教学评价B', 'verified', 1, 1);
    mqStmt.run('E0103', 'C02', db.prepare("SELECT id FROM capability_version WHERE capability_id=? AND grade=?").get('C02', 'L2').id, '["L1","L2"]', '教学评价A', 'verified', 1, 1);
    mqStmt.run('E0104', 'C03', v3.id, '["L1","L2"]', '教学评价A', 'verified', 1, 1);

    // ---------- 导师供给（个人容量共享） ----------
    const maStmt = db.prepare(
      'INSERT INTO mentor_availability (employee_id,period_start,period_end,location,total_slots,weekly_hours,notes) VALUES (?,?,?,?,?,?,?)'
    );
    maStmt.run('E0101', '2026-12-01', '2027-03-31', 'remote', 2, 8, '个人同期任务上限2');
    maStmt.run('E0102', '2026-12-01', '2027-03-31', 'remote', 1, 4, '容量1');
    maStmt.run('E0103', '2026-12-01', '2027-03-31', 'onsite', 2, 8, '');
    maStmt.run('E0104', '2026-12-01', '2027-03-31', 'remote', 3, 10, '');

    // ---------- 需求示例 ----------
    const demandStmt = db.prepare(
      `INSERT INTO learning_demand
       (id,employee_id,capability_id,target_grade,batch,org_id,current_level,current_evidence,business_reason,need_type,project_carrier,target_date,available_hours,prereq_ok,position_use,status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    demandStmt.run('D2026-001', 'E0201', 'C01', 'L2', '2026-B1', 'BR-A2', 'L1自述', '已参与2个项目辅助工作', '现岗补短板：独立投标需要', 'skill_gap', '某市政务云项目', '2027-03-31', 6, 'SC-07 L1 已完成', '投标阶段项目经理助理', 'waiting');
    demandStmt.run('D2026-002', 'E0202', 'C01', 'L1', '2026-B1', 'BR-A2', '无', '无', '新业务储备', 'new_biz', '某政务云一标段', '2027-02-28', 4, '', '售前支持', 'waiting');
    demandStmt.run('D2026-003', 'E0203', 'C02', 'L2', '2026-B1', 'BR-B1', 'L1自述', '完成2个模块方案', '关键岗位接续', 'job_gap', '某数据中心集成', '2027-03-31', 8, 'SC-03 L1', '方案设计岗', 'waiting');
    demandStmt.run('D2026-004', 'E0204', 'C03', 'L2', '2026-B1', 'BR-C1', 'L1已认定', '处理过基础工单', '现岗补短板', 'skill_gap', '某园区网络维护', '2027-04-30', 5, 'SC-11 L1', '运维骨干', 'waiting');
    demandStmt.run('D2026-005', 'E0205', 'C01', 'L2', '2026-B1', 'BR-A1', '无', '无', '跨专业复用', 'cross_reuse', 'EPC项目', '2027-05-31', 3, '', '交付工程师兼投标', 'biz_pending');
  };

  withTransaction(body);
  console.log('[seed] 种子数据写入完成');
}

/**
 * 三期演示数据（幂等）：
 * 用于既有库增量迁移到三期时补齐知识成果/应用复评/激励政策的演示数据。
 * 只补充新表数据，不动二期既有表，避免破坏已有业务记录。
 */
export function seedPhase3() {
  const knCount = db.prepare('SELECT COUNT(*) c FROM knowledge_asset').get().c;
  if (knCount > 0) return; // 已补过

  const body = () => {
    const pub = now();
    // ---------- 知识成果 ----------
    const knStmt = db.prepare(
      `INSERT INTO knowledge_asset (id,title,kind,capability_id,version_id,grade,author_id,reviewer_id,scope,summary,file_name,status,version_no,published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    const c01L2 = db.prepare("SELECT id FROM capability_version WHERE capability_id='C01' AND grade='L2'").get();
    const c02L2 = db.prepare("SELECT id FROM capability_version WHERE capability_id='C02' AND grade='L2'").get();
    knStmt.run('KN01', '招标文件解读指导书（L2）', 'guide', 'C01', c01L2.id, 'L2', 'E0101', 'E0020', '项目交付条线', '覆盖关键条款摘录、否决项识别、响应清单检查表', '招标解读指导书V1.pdf', 'published', 'V1', pub);
    knStmt.run('KN02', '采购文件否决条款自查表', 'checklist', 'C01', c01L2.id, 'L2', 'E0102', 'E0020', '项目交付条线', '投标阶段否决条款逐项自查，含常见陷阱', '否决条款自查表.xlsx', 'trial', 'V1', null);
    knStmt.run('KN03', '数据中心集成方案模板', 'course', 'C02', c02L2.id, 'L2', 'E0103', 'E0030', '方案设计条线', '含架构图、接口矩阵、成本估算模板', '集成方案模板.pptx', 'prof_review', 'V1', null);

    // ---------- 岗位应用复评（演示，学员 E0101 已完成培养并应用） ----------
    const arStmt = db.prepare(
      `INSERT INTO application_review (id,employee_id,capability_id,version_id,grade,project,evidence_desc,status)
       VALUES (?,?,?,?,?,?,?,'pending')`
    );
    arStmt.run('AR2026-1130-001', 'E0101', 'C01', c01L2.id, 'L2', '某市政务云项目', '独立完成投标项目招标解读与响应清单，项目已中标');

    // ---------- 激励政策 ----------
    const ipStmt = db.prepare(
      `INSERT INTO incentive_policy (code,name,type,calc_rule,amount,unit,budget,status,effective_from,effective_to,owner)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    );
    ipStmt.run('INC-P1', '考核通过激励', 'grant', '考核通过且应用验证完成后一次性发放', 2000, '元', 100000, 'published', '2026-12-01', '2027-12-31', '人力资源部');
    ipStmt.run('INC-P2', '导师带教激励', 'mentor', '按带教任务数×标准额，任务完成发放', 1500, '元', 50000, 'published', '2026-12-01', '2027-12-31', '人力资源部');
    ipStmt.run('INC-P3', '知识成果贡献激励', 'knowledge', '成果发布后发放', 800, '元', 20000, 'draft', '2026-12-01', '2027-12-31', '统筹办公室');

    // ---------- 激励单（演示） ----------
    const icStmt = db.prepare(
      `INSERT INTO incentive_claim (id,policy_id,employee_id,source_type,source_id,amount,calc_detail,status)
       VALUES (?,?,?,?,?,?,?,?)`
    );
    const p1 = db.prepare("SELECT id FROM incentive_policy WHERE code='INC-P1'").get();
    const p2 = db.prepare("SELECT id FROM incentive_policy WHERE code='INC-P2'").get();
    // 有真实考核通过记录则关联，否则用空 source 占位（source_id 空字符串）
    const passedAs = db.prepare('SELECT id FROM assessment WHERE passed=1 ORDER BY id LIMIT 1').get();
    const paidTask = db.prepare("SELECT id FROM training_assignment WHERE status='verification' OR status='completed' ORDER BY id LIMIT 1").get();
    icStmt.run('INC2026-1130-001', p1.id, passedAs ? (db.prepare('SELECT employee_id FROM assessment WHERE id=?').get(passedAs.id).employee_id) : 'E0101', 'assessment', passedAs ? passedAs.id : '', 2000, '考核通过激励：标准额 2000 元', 'estimated');
    icStmt.run('INC2026-1129-002', p2.id, 'E0101', 'mentor', paidTask ? paidTask.id : '', 1500, '导师带教激励：带教任务标准额 1500 元', paidTask ? 'paid' : 'estimated');
  };

  withTransaction(body);
  console.log('[seed-phase3] 三期演示数据写入完成');
}

if (process.argv[1] && process.argv[1].endsWith('db/seed.js')) {
  seed();
  seedPhase3();
}
