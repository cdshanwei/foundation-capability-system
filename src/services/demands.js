/**
 * 需求申报服务
 * 对应设计方案 3.4：需求行=员工+能力+目标等级+批次；
 * 状态机：draft→unit_pending→biz_pending→waiting→assigned/withdrawn/merged；
 * 重复或相近需求归并，保留来源单位及历史。
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent } from './auth.js';

export function listDemands({ status, orgId, employeeId, capabilityId } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('d.status=?'); params.push(status); }
  if (orgId) { conds.push('d.org_id=?'); params.push(orgId); }
  if (employeeId) { conds.push('d.employee_id=?'); params.push(employeeId); }
  if (capabilityId) { conds.push('d.capability_id=?'); params.push(capabilityId); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT d.*, c.code, c.name AS cap_name, e.name AS employee_name, org.name AS org_name
    FROM learning_demand d
    JOIN capability c ON c.id=d.capability_id
    JOIN employee e ON e.id=d.employee_id
    JOIN organization org ON org.id=d.org_id
    ${where}
    ORDER BY d.created_at DESC
  `).all(...params);
}

export function getDemand(id) {
  return db.prepare(`
    SELECT d.*, c.code, c.name AS cap_name, e.name AS employee_name, org.name AS org_name
    FROM learning_demand d
    JOIN capability c ON c.id=d.capability_id
    JOIN employee e ON e.id=d.employee_id
    JOIN organization org ON org.id=d.org_id
    WHERE d.id=?
  `).get(id);
}

/** 创建需求（带查重：同员工同能力同等级合并提示） */
export function createDemand({ employeeId, capabilityId, targetGrade, batch, orgId, currentLevel, currentEvidence, businessReason, needType, projectCarrier, targetDate, availableHours, prereqOk, positionUse, operatorId }) {
  return withTransaction(() => {
    const dup = db.prepare(`
      SELECT id FROM learning_demand
      WHERE employee_id=? AND capability_id=? AND target_grade=? AND batch=?
    `).get(employeeId, capabilityId, targetGrade, batch || '');
    if (dup) throw new Error(`已存在相同需求记录 ${dup.id}（同员工+能力+等级+批次），请归并或修改`);

    const ver = db.prepare(`
      SELECT COUNT(*) c FROM capability_version WHERE capability_id=? AND grade=? AND status='published'
    `).get(capabilityId, targetGrade);
    if (ver.c === 0) throw new Error(`目标等级 ${targetGrade} 无已发布标准版本，需求无法立项`);

    const id = genDemandId();
    db.prepare(`
      INSERT INTO learning_demand
        (id, employee_id, capability_id, target_grade, batch, org_id, current_level, current_evidence,
         business_reason, need_type, project_carrier, target_date, available_hours, prereq_ok, position_use, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unit_pending')
    `).run(id, employeeId, capabilityId, targetGrade, batch || '', orgId, currentLevel || '', currentEvidence || '',
           businessReason || '', needType || 'job_gap', projectCarrier || '', targetDate || null,
           availableHours || 0, prereqOk || '', positionUse || '');

    logEvent('learning_demand', id, 'create', operatorId, null, 'unit_pending', '');
    return { id, status: 'unit_pending' };
  });
}

function genDemandId() {
  const d = new Date();
  const rand = Math.floor(Math.random() * 9000 + 1000);
  return `D${d.getFullYear()}-${rand}`;
}

const DEMAND_TRANSITIONS = {
  draft: ['unit_pending', 'withdrawn'],
  unit_pending: ['biz_pending', 'draft', 'withdrawn'],
  biz_pending: ['waiting', 'unit_pending', 'withdrawn'],
  waiting: ['assigned', 'withdrawn', 'merged'],
  assigned: ['waiting'],
  withdrawn: [],
  merged: [],
};

/** 需求状态流转（单位审核→业务审核→待匹配） */
export function transitionDemand(id, to, operatorId, reason = '') {
  return withTransaction(() => {
    const d = db.prepare('SELECT * FROM learning_demand WHERE id=?').get(id);
    if (!d) throw new Error('需求不存在');
    if (!(DEMAND_TRANSITIONS[d.status] || []).includes(to)) {
      throw new Error(`需求状态不允许 ${d.status} → ${to}`);
    }
    db.prepare(`UPDATE learning_demand SET status=? WHERE id=?`).run(to, id);
    logEvent('learning_demand', id, 'transition', operatorId, d.status, to, reason);
    return { id, from: d.status, to };
  });
}

export function listEmployees() {
  return db.prepare(`
    SELECT e.*, org.name AS org_name FROM employee e
    JOIN organization org ON org.id=e.org_id
    WHERE e.status='active' ORDER BY e.id
  `).all();
}

export function listOrganizations() {
  return db.prepare('SELECT * FROM organization ORDER BY type, id').all();
}
