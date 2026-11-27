/**
 * 独立考核服务
 * 对应设计方案 4.2：
 *  - 实操评分采用已发布评分表，保存每项得分、关键否决项及证据
 *  - 任何关键否决项不通过即不能认定达标（一票否决）
 *  - 缺少实际项目可用经批准的模拟任务，档案标注模拟认定
 *  - 通过考核但没有应用证据 → 标记待应用验证，不自动完成全过程
 *  - 申诉由原考核人员之外的授权人员复核
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent, assertNoConflict } from './auth.js';

/** 查询已发布评分维度（从能力标准中拆出评分维度/否决项文本，二期简化为结构化字段） */
export function getScoreSpec(capabilityId, grade) {
  return db.prepare(`
    SELECT * FROM capability_version
    WHERE capability_id=? AND grade=? AND status='published'
  `).get(capabilityId, grade);
}

/** 新建考核单（独立考核人，须回避） */
export function createAssessment({ type, assignmentId, qualifiedBy, assessorId, operatorId, simulation = false }) {
  return withTransaction(() => {
    let employeeId, capabilityId, versionId, grade;
    if (type === 'assignment') {
      const ta = db.prepare(`
        SELECT ta.*, cv.id AS v_id, cv.grade AS v_grade
        FROM training_assignment ta JOIN capability_version cv ON cv.id=ta.version_id
        WHERE ta.id=?
      `).get(assignmentId);
      if (!ta) throw new Error('任务不存在');
      if (ta.status !== 'ready_to_assess') throw new Error(`任务状态（${ta.status}）尚未进入待考核`);
      // 导师建议送考（qualifiedBy）已经达成；此处校验考核人回避
      employeeId = ta.learner_id; capabilityId = ta.capability_id; versionId = ta.version_id; grade = ta.grade;
    } else if (type === 'direct') {
      // 直接认定：学员可直接申请独立考核
      employeeId = qualifiedBy; 
      const ver = db.prepare(`SELECT * FROM capability_version WHERE capability_id=? AND grade=? AND status='published'`).get(null, null);
      throw new Error('直接认定二期请通过需求链路创建（教学 plan 接口未开放）');
    } else {
      throw new Error('未知考核类型');
    }

    // 回避：考核人不能为学员本人
    assertNoConflict('assess', { assessorId, learnerId: employeeId });
    // 考核人必须是独立考核角色（审核由路由层做），此处强制其不属于学员所在任务主导师
    const isMainMentor = db.prepare(`
      SELECT COUNT(*) c FROM training_assignment ta
      JOIN assignment_mentor am ON am.assignment_id=ta.id
      WHERE ta.id=? AND am.employee_id=?
    `).get(assignmentId, assessorId).c;
    if (isMainMentor > 0) {
      throw new Error('主导师不能担任本人学员的独立主考（回避规则）');
    }

    const id = genId('AS');
    db.prepare(`
      INSERT INTO assessment
        (id, type, assignment_id, employee_id, capability_id, version_id, grade, assessor_id, status)
      VALUES (?,?,?,?,?,?,?,?,'draft')
    `).run(id, type, assignmentId || null, employeeId, capabilityId, versionId, grade, assessorId);

    logEvent('assessment', id, 'create', operatorId, null, 'draft', simulation ? '模拟任务考核' : '实操考核');
    return { id, employee_id: employeeId, capability_id: capabilityId, version_id: versionId, grade, status: 'draft' };
  });
}

function genId(prefix) {
  const d = new Date(); const y = d.getFullYear();
  const rand = Math.floor(Math.random() * 900 + 100);
  return `${prefix}${y}-${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${rand}`;
}

/** 提交考核结果：scores 为 [{name,score,total,veto}]，veto=true 表示该项为关键否决项 */
export function submitAssessment(id, { scores, totalScore, conclusion, operatorId, simulation = false }) {
  return withTransaction(() => {
    const as = db.prepare('SELECT * FROM assessment WHERE id=?').get(id);
    if (!as) throw new Error('考核单不存在');
    if (as.status !== 'draft') throw new Error(`考核单状态（${as.status}）不可提交`);

    // 关键否决项一票否决
    const vetoFails = (scores || []).filter(s => s.veto && (s.score < (s.vetoPassScore ?? s.total ?? 60)));
    const vetoFailed = vetoFails.length > 0;

    // 总分达标线（二期默认60）
    const totalReal = typeof totalScore === 'number' ? totalScore : (scores || []).reduce((a, s) => a + (s.score || 0), 0);
    const passLine = 60;
    const passed = !vetoFailed && totalReal >= passLine;

    db.prepare(`
      UPDATE assessment SET scores=?, total_score=?, conclusion=?, passed=?, veto_failed=?, status='submitted', review_status='pending'
      WHERE id=?
    `).run(JSON.stringify(scores || []), totalReal, conclusion || '', passed ? 1 : 0, vetoFailed ? 1 : 0, id);

    // 结果写回员工能力档案（4.2：认定写入档案，有效期）
    const { employee_id, capability_id, version_id, grade } = as;
    const ver = db.prepare('SELECT valid_years FROM capability_version WHERE id=?').get(version_id);
    const validUntil = addYears(new Date(), ver.valid_years || 2);

    const existing = db.prepare(`
      SELECT id FROM employee_capability
      WHERE employee_id=? AND capability_id=? AND grade=? AND version_id=?
    `).get(employee_id, capability_id, grade, version_id);
    if (passed) {
      if (existing) {
        db.prepare(`
          UPDATE employee_capability SET status='verified', source=?, certified_at=datetime('now','localtime'), valid_until=?, assessment_id=?
          WHERE id=?
        `).run(simulation ? 'verified_sim' : 'verified', validUntil, id, existing.id);
      } else {
        db.prepare(`
          INSERT INTO employee_capability (employee_id, capability_id, version_id, grade, source, status, certified_at, valid_until, assessment_id)
          VALUES (?,?,?,?,?,?,datetime('now','localtime'),?,?)
        `).run(employee_id, capability_id, version_id, grade, simulation ? 'verified_sim' : 'verified', 'verified', validUntil, id);
      }
      // 4.2：通过考核但没有应用证据 → 任务进入待应用验证，不自动完成
      if (as.assignment_id) {
        const ta = db.prepare('SELECT status FROM training_assignment WHERE id=?').get(as.assignment_id);
        if (ta && ta.status === 'ready_to_assess') {
          db.prepare(`UPDATE training_assignment SET status='verification' WHERE id=?`).run(as.assignment_id);
          logEvent('training_assignment', as.assignment_id, 'to_verification', operatorId, 'ready_to_assess', 'verification', '考核通过，待岗位应用验证');
        }
      }
    } else {
      // 不通过 → 任务进入补训
      if (as.assignment_id) {
        db.prepare(`
          UPDATE training_assignment SET status='remedial' WHERE id=?
        `).run(as.assignment_id);
        logEvent('training_assignment', as.assignment_id, 'remedial', operatorId, 'ready_to_assess', 'remedial', '考核未达标进入补训');
      }
    }

    logEvent('assessment', id, 'submit', operatorId, 'draft', 'submitted',
      `总分${totalReal}，关键否决${vetoFails.length}项，${passed ? '达标' : '未达标'}`);
    return { id, passed, veto_failed: vetoFailed, total_score: totalReal, status: 'submitted' };
  });
}

/** 复核（申诉由非原考核人复核；二期简化：复核可更正或确认） */
export function reviewAssessment(id, { decision, note, operatorId }) {
  return withTransaction(() => {
    const as = db.prepare('SELECT * FROM assessment WHERE id=?').get(id);
    if (!as) throw new Error('考核单不存在');
    if (as.status !== 'submitted') throw new Error('只能复核已提交的考核');
    if (as.assessor_id === operatorId) throw new Error('原考核人不能复核本人考核（回避规则）');

    if (decision === 'correct') {
      db.prepare(`UPDATE assessment SET review_status='corrected', status='revoked' WHERE id=?`).run(id);
      // 回退档案
      db.prepare(`
        UPDATE employee_capability SET status='pending', source='claim', assessment_id=NULL, valid_until=NULL
        WHERE assessment_id=?
      `).run(id);
      logEvent('assessment', id, 'revoke', operatorId, 'submitted', 'revoked', note || '');
      return { id, status: 'revoked' };
    }
    db.prepare(`UPDATE assessment SET review_status='reviewed' WHERE id=?`).run(id);
    logEvent('assessment', id, 'review', operatorId, 'submitted', 'reviewed', note || '');
    return { id, status: 'submitted', review_status: 'reviewed' };
  });
}

/** 岗位应用验证：通过考核但无应用证据时登记，确认后任务才 completed */
export function recordApplication({ employeeId, capabilityId, versionId, grade, project, evidenceDesc, operatorId }) {
  return withTransaction(() => {
    const id = genIdId('AR');
    db.prepare(`
      INSERT INTO application_review (employee_id, capability_id, version_id, grade, project, evidence_desc, status)
      VALUES (?,?,?,?,?,?,'pending')
    `).run(employeeId, capabilityId, versionId, grade, project || '', evidenceDesc || '');
    logEvent('application_review', id, 'create', operatorId, null, 'pending', '');
    return { id, status: 'pending' };
  });
}

function genIdId(p) { const d = new Date(); const r = Math.floor(Math.random()*900+100); return `${p}${d.getFullYear()}-${r}`; }

function addYears(date, years) {
  const d = new Date(date);
  d.setFullYear(d.getFullYear() + years);
  return d.toISOString().slice(0, 10);
}

export function listAssessments({ employeeId, assessorId, status } = {}) {
  const conds = [];
  const params = [];
  if (employeeId) { conds.push('a.employee_id=?'); params.push(employeeId); }
  if (assessorId) { conds.push('a.assessor_id=?'); params.push(assessorId); }
  if (status) { conds.push('a.status=?'); params.push(status); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT a.*, c.code, c.name AS cap_name, e.name AS learner_name, ast.name AS assessor_name
    FROM assessment a
    JOIN capability c ON c.id=a.capability_id
    JOIN employee e ON e.id=a.employee_id
    JOIN employee ast ON ast.id=a.assessor_id
    ${where}
    ORDER BY a.created_at DESC
  `).all(...params);
}
