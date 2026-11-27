/**
 * 能力目录服务
 * 对应设计方案 3.1：能力标准完整字段、状态机（草稿→审核→发布→修订/停用）、
 * 已发布版本只读；培养立项时锁定版本。
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent } from './auth.js';

export function listCapabilities() {
  return db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM capability_version cv WHERE cv.capability_id=c.id AND cv.status='published') published_versions,
      (SELECT COUNT(*) FROM capability_version cv WHERE cv.capability_id=c.id) total_versions
    FROM capability c ORDER BY c.code
  `).all();
}

export function getCapability(id) {
  return db.prepare('SELECT * FROM capability WHERE id=?').get(id);
}

export function getCapabilityVersions(capabilityId) {
  return db.prepare('SELECT * FROM capability_version WHERE capability_id=? ORDER BY version_no, grade').all(capabilityId);
}

/** 创建能力标准（含初始版本）；id 自动生成 C 系列，code 未传时自动生成 SC 系列 */
export function createCapability({ code, name, department, businessScenario, applyPositions, specialty, versionData, operatorId }) {
  return withTransaction(() => {
    const finalCode = (code && String(code).trim()) ? String(code).trim() : genCapCode();
    const dup = db.prepare('SELECT id FROM capability WHERE code=?').get(finalCode);
    if (dup) throw new Error(`能力编码 ${finalCode} 已存在`);
    const id = genCapId();
    db.prepare(`
      INSERT INTO capability (id, code, name, department, business_scenario, apply_positions, specialty, status)
      VALUES (?,?,?,?,?,?,?,'draft')
    `).run(id, finalCode, name, department, businessScenario || '', applyPositions || '', specialty || '');

    const v = versionData || {};
    db.prepare(`
      INSERT INTO capability_version
        (capability_id, version_no, grade, grade_name, standard, prereq, job_permit,
         assessment_task, score_dimensions, veto_items, evidence_requirements, valid_years, status, owner)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?)
    `).run(id, v.versionNo || 'V1.0', v.grade || 'L1', v.gradeName || '', v.standard || '', v.prereq || '',
           v.jobPermit || '', v.assessmentTask || '', v.scoreDimensions || '', v.vetoItems || '',
           v.evidenceRequirements || '', v.validYears || 2, v.owner || '');

    logEvent('capability', id, 'create', operatorId, null, 'draft', '');
    return { id, code: finalCode };
  });
}

/** 自动生成能力 id：取库内现有最大 C{编号} +1（如 C05）；无则从 C01 起 */
function genCapId() {
  const row = db.prepare("SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) AS m FROM capability WHERE id GLOB 'C[0-9]*'").get();
  const next = (row && row.m ? Number(row.m) : 0) + 1;
  return `C${String(next).padStart(2, '0')}`;
}

/** 自动生成能力编码：取库内现有最大 SC-{编号} +1（如 SC-13）；无则从 SC-01 起 */
function genCapCode() {
  const row = db.prepare("SELECT MAX(CAST(SUBSTR(code, 4) AS INTEGER)) AS m FROM capability WHERE code GLOB 'SC-[0-9]*'").get();
  const next = (row && row.m ? Number(row.m) : 0) + 1;
  return `SC-${String(next).padStart(2, '0')}`;
}

/** 发布/修订/停用版本状态机 */
export function transitionCapabilityVersion(id, to, operatorId, reason = '') {
  return withTransaction(() => {
    const ver = db.prepare('SELECT * FROM capability_version WHERE id=?').get(id);
    if (!ver) throw new Error('版本不存在');
    const allowed = {
      draft: ['auditing', 'disabled'],
      auditing: ['published', 'draft'],
      published: ['published', 'disabled'],  // 修订：新版本走新行
      disabled: [],
    };
    if (!(allowed[ver.status] || []).includes(to)) {
      throw new Error(`版本状态不允许 ${ver.status} → ${to}`);
    }
    if (to === 'published') {
      // 发布需标准、考核、证据及归口完整（2.x 门槛）
      if (!ver.standard || !ver.assessment_task || !ver.veto_items || !ver.evidence_requirements) {
        throw new Error('发布门槛未满足：标准/考核任务/否决项/证据要求不完整');
      }
    }
    db.prepare(`UPDATE capability_version SET status=?, published_at=CASE WHEN ?='published' THEN datetime('now','localtime') ELSE published_at END WHERE id=?`)
      .run(to, to, id);
    // 能力整体状态联动
    if (to === 'published') {
      db.prepare(`UPDATE capability SET status='published' WHERE id=?`).run(ver.capability_id);
    }
    logEvent('capability_version', String(id), to, operatorId, ver.status, to, reason);
    return { id, status: to };
  });
}

export function listMentors({ status, capabilityId } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('mq.status=?'); params.push(status); }
  if (capabilityId) { conds.push('mq.capability_id=?'); params.push(capabilityId); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT mq.*, e.name AS mentor_name, e.org_id, org.name AS org_name,
           c.code, c.name AS cap_name,
           ma.total_slots, ma.weekly_hours,
           (SELECT COUNT(*) FROM resource_reservation rr
             JOIN training_assignment ta ON ta.id=rr.assignment_id
             WHERE rr.mentor_id=mq.employee_id
               AND rr.status IN ('pending','confirmed')
               AND ta.status NOT IN ('cancelled','completed')) AS active_slots
    FROM mentor_qualification mq
    JOIN employee e ON e.id=mq.employee_id
    JOIN organization org ON org.id=e.org_id
    JOIN capability c ON c.id=mq.capability_id
    JOIN capability_version cv ON cv.id=mq.version_id
    LEFT JOIN mentor_availability ma ON ma.employee_id=mq.employee_id
    ${where}
    ORDER BY mq.created_at DESC
  `).all(...params);
}

/** 导师入库：四项资格（有效能力证明+教学评价+意愿+单位确认） */
export function registerMentor({ employeeId, capabilityId, grade, teachingEval, will, unitConfirmed, operatorId }) {
  return withTransaction(() => {
    // 能力证明：必须已认证对应能力
    const cert = db.prepare(`
      SELECT ec.* FROM employee_capability ec
      WHERE ec.employee_id=? AND ec.capability_id=? AND ec.status='verified' AND ec.grade=?
    `).get(employeeId, capabilityId, grade);
    if (!cert) {
      throw new Error('导师资格入库失败：无有效能力证明（需先获得该能力认定）');
    }
    const ver = db.prepare(`
      SELECT id FROM capability_version WHERE capability_id=? AND grade=? AND status='published'
    `).get(capabilityId, grade);
    if (!ver) throw new Error('目标等级标准未发布');

    const dup = db.prepare(`
      SELECT id FROM mentor_qualification WHERE employee_id=? AND capability_id=? AND version_id=?
    `).get(employeeId, capabilityId, ver.id);
    const teachable = grade === 'L3' ? ['L3'] : grade === 'L2' ? ['L2'] : ['L1'];
    if (dup) {
      db.prepare(`
        UPDATE mentor_qualification SET teachable_grades=?, teaching_eval=?, will=?, unit_confirmed=?, status='pending' WHERE id=?
      `).run(JSON.stringify(teachable), teachingEval || '', will ? 1 : 0, unitConfirmed ? 1 : 0, dup.id);
      logEvent('mentor_qualification', String(dup.id), 'reapply', operatorId, 'pending', 'pending', '重新申报');
      return { id: dup.id, status: 'pending' };
    }
    const res = db.prepare(`
      INSERT INTO mentor_qualification (employee_id, capability_id, version_id, teachable_grades, teaching_eval, status, will, unit_confirmed)
      VALUES (?,?,?,?,?,'pending',?,?)
    `).run(employeeId, capabilityId, ver.id, JSON.stringify(teachable), teachingEval || '', will ? 1 : 0, unitConfirmed ? 1 : 0);
    logEvent('mentor_qualification', String(res.lastInsertRowid), 'create', operatorId, null, 'pending', '');
    return { id: Number(res.lastInsertRowid), status: 'pending' };
  });
}

/** 导师资格审核：四项资格均满足才有效 */
export function reviewMentorQualification(id, { decision, reason, operatorId }) {
  return withTransaction(() => {
    const mq = db.prepare('SELECT * FROM mentor_qualification WHERE id=?').get(id);
    if (!mq) throw new Error('资格记录不存在');
    if (mq.status !== 'pending') throw new Error('仅待核验的资格可审核');
    if (decision === 'approve') {
      if (!mq.will || !mq.unit_confirmed) {
        throw new Error('导师意愿或单位资源确认缺失，不可通过');
      }
      db.prepare(`UPDATE mentor_qualification SET status='verified', reason='' WHERE id=?`).run(id);
      logEvent('mentor_qualification', String(id), 'approve', operatorId, 'pending', 'verified', '');
    } else {
      db.prepare(`UPDATE mentor_qualification SET status='pending', reason=? WHERE id=?`).run(reason || '', id);
      logEvent('mentor_qualification', String(id), 'reject', operatorId, 'pending', 'pending', reason || '');
    }
    return { id, status: decision === 'approve' ? 'verified' : 'pending' };
  });
}

/** 学员能力档案 */
export function employeeCapabilities(employeeId) {
  return db.prepare(`
    SELECT ec.*, c.code, c.name AS cap_name, cv.version_no, cv.grade_name
    FROM employee_capability ec
    JOIN capability c ON c.id=ec.capability_id
    JOIN capability_version cv ON cv.id=ec.version_id
    WHERE ec.employee_id=?
    ORDER BY ec.certified_at DESC
  `).all(employeeId);
}
