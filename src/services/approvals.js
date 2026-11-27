/**
 * 业务审批流服务（通用审批链）
 * 挂接对象：assignment 培养任务 / learning_demand 培养需求 / assessment 考核单 / capability_version 能力版本
 * 设计：
 *  - 一个单据同一时间只有一条审核中的审批流（UNIQUE object_type+object_id）
 *  - 审批链为多级顺序：step 1→2→…→N，全部通过则整流 approved 并联动业务状态推进
 *  - 任一级驳回则整流 rejected，并联动业务状态回退
 *  - 发起人可撤回（running 时）；审批操作用回避规则校验
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent, assertNoConflict } from './auth.js';

export const OBJ_TYPES = ['assignment', 'learning_demand', 'assessment', 'capability_version'];

/** 单据标题（用于流程标题缺省时） */
function objectTitle(objectType, objectId, row) {
  switch (objectType) {
    case 'assignment': return `培养任务立项审批 · ${row?.cap_name || objectId}`;
    case 'learning_demand': return `培养需求审批 · ${row?.cap_name || objectId}`;
    case 'assessment': return `考核单复核审批 · ${objectId}`;
    case 'capability_version': return `能力标准发布审批 · ${row?.name || ''} ${row?.version_no || ''}`;
    default: return `审批 · ${objectId}`;
  }
}

/** 校验 object 存在性并取联动所需的当前状态、标题信息 */
function loadObject(objectType, objectId) {
  switch (objectType) {
    case 'assignment':
      return db.prepare(`
        SELECT ta.*, c.name AS cap_name FROM training_assignment ta
        LEFT JOIN capability c ON c.id=ta.capability_id WHERE ta.id=?
      `).get(objectId) || null;
    case 'learning_demand':
      return db.prepare(`
        SELECT d.*, c.name AS cap_name FROM learning_demand d
        LEFT JOIN capability c ON c.id=d.capability_id WHERE d.id=?
      `).get(objectId) || null;
    case 'assessment':
      return db.prepare('SELECT * FROM assessment WHERE id=?').get(objectId) || null;
    case 'capability_version':
      return db.prepare(`
        SELECT cv.*, c.name, c.code FROM capability_version cv
        LEFT JOIN capability c ON c.id=cv.capability_id WHERE cv.id=?
      `).get(objectId) || null;
    default: return null;
  }
}

/**
 * 创建审批流
 * @param {object} p { objectType, objectId, title?, approvers:[{employeeId, roleLabel?}], operatorId }
 * approvers 至少 1 人，按顺序多级审批
 */
export function createApproval({ objectType, objectId, title, approvers, operatorId }) {
  if (!OBJ_TYPES.includes(objectType)) throw new Error(`不支持的单据类型 ${objectType}`);
  const target = loadObject(objectType, objectId);
  if (!target) throw new Error('审批对象不存在');
  const list = (approvers || []).filter(a => a && a.employeeId);
  if (!list.length) throw new Error('请至少选择一位审批人');
  // 去重：同一审批人不允许出现在多个节点
  const seen = new Set();
  for (const a of list) {
    if (seen.has(a.employeeId)) throw new Error(`审批人 ${a.employeeId} 重复，请调整审批链`);
    seen.add(a.employeeId);
  }
  // 回避：发起人不能审批自己的事项
  if (list.some(a => a.employeeId === operatorId)) {
    throw new Error('发起人不能同时作为审批人（回避规则）');
  }
  return withTransaction(() => {
    // 唯一性：同一单据只能有一条活流
    const alive = db.prepare(`
      SELECT id FROM approval_flow
      WHERE object_type=? AND object_id=? AND status IN ('running')
    `).get(objectType, objectId);
    if (alive) throw new Error('该单据已有审批流在进行中，请先处理');
    // 审批人必须存在
    for (const a of list) {
      const e = db.prepare('SELECT id FROM employee WHERE id=?').get(a.employeeId);
      if (!e) throw new Error(`审批人 ${a.employeeId} 不存在`);
    }
    const finalTitle = title || objectTitle(objectType, objectId, target);
    const res = db.prepare(`
      INSERT INTO approval_flow (object_type, object_id, title, creator_id, current_step, status)
      VALUES (?,?,?,?,1,'running')
    `).run(objectType, objectId, finalTitle, operatorId);
    const flowId = Number(res.lastInsertRowid);
    list.forEach((a, i) => {
      db.prepare(`
        INSERT INTO approval_node (flow_id, step_no, approver_id, role_label, status)
        VALUES (?,?,?,?, 'pending')
      `).run(flowId, i + 1, a.employeeId, a.roleLabel || '审批人');
    });
    logEvent('approval_flow', String(flowId), 'submit', operatorId, null, 'running',
      `${objectType}:${objectId} 发起审批（${list.length} 级）`);
    return getApprovalFlow(flowId);
  });
}

/** 查询单个流程（含节点链与关联单据信息） */
export function getApprovalFlow(flowId) {
  const f = db.prepare(`
    SELECT f.*, e.name AS creator_name, e.org_id AS creator_org
    FROM approval_flow f LEFT JOIN employee e ON e.id=f.creator_id
    WHERE f.id=?
  `).get(flowId);
  if (!f) return null;
  const nodes = db.prepare(`
    SELECT n.*, e.name AS approver_name
    FROM approval_node n LEFT JOIN employee e ON e.id=n.approver_id
    WHERE n.flow_id=? ORDER BY n.step_no
  `).all(flowId);
  const obj = loadObject(f.object_type, f.object_id);
  return { ...f, nodes, obj: obj || null };
}

/** 按单据查流（含节点打印到明文） */
export function findFlowsByObject(objectType, objectId) {
  return db.prepare(`
    SELECT * FROM approval_flow WHERE object_type=? AND object_id=? ORDER BY id DESC
  `).all(objectType, objectId)
    .map(f => getApprovalFlow(f.id));
}

/** 历史流列表（含节点、发起人名） */
export function listFlows({ status, mineAsApprover, approverId, creatorId, limit = 100 } = {}) {
  let sql = `
    SELECT f.* FROM approval_flow f WHERE 1=1
  `;
  const params = [];
  if (status) { sql += ' AND f.status=?'; params.push(status); }
  if (creatorId) { sql += ' AND f.creator_id=?'; params.push(creatorId); }
  if (mineAsApprover && approverId) {
    sql += ` AND EXISTS (SELECT 1 FROM approval_node n WHERE n.flow_id=f.id AND n.approver_id=? AND n.status='pending')`;
    params.push(approverId);
  }
  sql += ` ORDER BY f.created_at DESC LIMIT ?`;
  params.push(limit);
  return db.prepare(sql).all(...params).map(f => getApprovalFlow(f.id));
}

/** 我的待办：作为审批人且节点 pending */
export function myTodos(employeeId) {
  return listFlows({ mineAsApprover: true, approverId: employeeId });
}

/**
 * 审批操作（通过/驳回）
 * 通过：当前节点 approved→推进；最后一个通过则整流 approved + 联动业务状态
 * 驳回：当前节点 rejected→整流 rejected + 联动业务回退
 */
export function decideApproval(nodeId, { decision, operatorId, comment = '' }) {
  const node = db.prepare(`
    SELECT n.*, f.object_type, f.object_id, f.status AS flow_status, f.current_step,
           f.creator_id FROM approval_node n
    JOIN approval_flow f ON f.id=n.flow_id
    WHERE n.id=?
  `).get(nodeId);
  if (!node) throw new Error('审批节点不存在');
  if (node.flow_status !== 'running') throw new Error(`流程已${node.flow_status === 'approved' ? '全部通过' : '结束'}，不可再审批`);
  if (node.step_no !== node.current_step) throw new Error(`尚未轮到该审批人（当前第 ${node.current_step} 步）`);
  if (node.approver_id !== operatorId) throw new Error('只能审批指派给自己的节点（回避）');
  return withTransaction(() => {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    if (decision === 'approve') {
      db.prepare(`
        UPDATE approval_node SET status='approved', comment=?, decided_at=? WHERE id=?
      `).run(comment, now, nodeId);
      const total = db.prepare('SELECT COUNT(*) c FROM approval_node WHERE flow_id=?').get(node.flow_id).c;
      if (node.step_no >= total) {
        // 末节点通过 → 整流通过 + 业务联动
        db.prepare(`
          UPDATE approval_flow SET status='approved', current_step=?, finished_at=? WHERE id=?
        `).run(node.step_no, now, node.flow_id);
        try { advanceBusiness(node.object_type, node.object_id, node.flow_id, operatorId); }
        catch (e) { console.warn('[approvals] 业务联动失败（不影响审批结论）:', e.message); }
        logEvent('approval_flow', String(node.flow_id), 'approve_finish', operatorId, 'running', 'approved',
          `${node.object_type}:${node.object_id} 全部节点通过`);
      } else {
        db.prepare(`
          UPDATE approval_flow SET current_step=? WHERE id=?
        `).run(node.step_no + 1, node.flow_id);
        logEvent('approval_flow', String(node.flow_id), 'approve', operatorId, 'running', 'running',
          `第${node.step_no}级通过，转第${node.step_no + 1}级 ${comment}`.trim());
      }
    } else if (decision === 'reject') {
      db.prepare(`
        UPDATE approval_node SET status='rejected', comment=?, decided_at=? WHERE id=?
      `).run(comment, now, nodeId);
      db.prepare(`
        UPDATE approval_flow SET status='rejected', finished_at=? WHERE id=?
      `).run(now, node.flow_id);
      try { rejectBusiness(node.object_type, node.object_id, node.flow_id, operatorId, comment); }
      catch (e) { console.warn('[approvals] 业务回退联动失败:', e.message); }
      logEvent('approval_flow', String(node.flow_id), 'reject', operatorId, 'running', 'rejected',
        `第${node.step_no}级驳回：${comment}`.trim());
    } else {
      throw new Error('无效决策：approve/reject');
    }
    return getApprovalFlow(node.flow_id);
  });
}

/** 发起人撤回（仅 running 且当前节点尚未处理时） */
export function withdrawApproval(flowId, operatorId) {
  return withTransaction(() => {
    const f = db.prepare('SELECT * FROM approval_flow WHERE id=?').get(flowId);
    if (!f) throw new Error('审批流不存在');
    if (f.creator_id !== operatorId) throw new Error('仅发起人可撤回');
    if (f.status !== 'running') throw new Error(`流程已结束（${f.status}），不可撤回`);
    const cur = db.prepare(`
      SELECT * FROM approval_node WHERE flow_id=? AND step_no=? AND status='pending'
    `).get(flowId, f.current_step);
    if (!cur) throw new Error('当前节点已处理，无法撤回');
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    db.prepare(`
      UPDATE approval_node SET status='skipped', comment='发起人撤回', decided_at=? WHERE flow_id=? AND status='pending'
    `).run(now, flowId);
    db.prepare(`UPDATE approval_flow SET status='withdrawn', finished_at=? WHERE id=?`).run(now, flowId);
    logEvent('approval_flow', String(flowId), 'withdraw', operatorId, 'running', 'withdrawn', '发起人撤回');
    return getApprovalFlow(flowId);
  });
}

/* ================= 业务状态联动（审批结论 → 单据状态机推进） ================= */

/** 审批全部通过后的业务推进 */
function advanceBusiness(objectType, objectId, flowId, operatorId) {
  switch (objectType) {
    case 'assignment': {
      // 培养任务：pending 拟安排 →（审批通过）→ confirmed 待确认（占容量）——已确认表示审批通过
      const ta = db.prepare('SELECT status FROM training_assignment WHERE id=?').get(objectId);
      if (ta && ta.status === 'pending') {
        db.prepare('UPDATE training_assignment SET status=? WHERE id=?').run('confirmed', objectId);
        db.prepare(`
          UPDATE resource_reservation SET status='confirmed' WHERE assignment_id=? AND status='pending'
        `).run(objectId);
        logEvent('training_assignment', objectId, 'approval_passed', operatorId, 'pending', 'confirmed', '审批流通过自动确认');
      }
      break;
    }
    case 'learning_demand': {
      // 培养需求：biz_pending 业务待审 →（审批通过）→ waiting 待匹配
      const d = db.prepare('SELECT status FROM learning_demand WHERE id=?').get(objectId);
      if (d && (d.status === 'biz_pending' || d.status === 'unit_checked')) {
        db.prepare('UPDATE learning_demand SET status=? WHERE id=?').run('waiting', objectId);
        logEvent('learning_demand', objectId, 'approval_passed', operatorId, d.status, 'waiting', '审批流通过自动待匹配');
      }
      break;
    }
    case 'assessment': {
      // 考核单：提交后复核 → 复核通过
      const a = db.prepare('SELECT status, review_status FROM assessment WHERE id=?').get(objectId);
      if (a && a.review_status === 'pending') {
        db.prepare(`UPDATE assessment SET review_status='reviewed', status=CASE WHEN status='draft' THEN 'submitted' ELSE status END WHERE id=?`).run(objectId);
        logEvent('assessment', objectId, 'approval_passed', operatorId, a.status, 'submitted', '审批流通过自动复核');
      }
      break;
    }
    case 'capability_version': {
      // 能力版本：auditing 审核中 →（审批通过）→ published 发布
      const v = db.prepare('SELECT status FROM capability_version WHERE id=?').get(objectId);
      if (v && v.status === 'auditing') {
        db.prepare(`UPDATE capability_version SET status='published' WHERE id=?`).run(objectId);
        logEvent('capability_version', String(objectId), 'approval_passed', operatorId, 'auditing', 'published', '审批流通过自动发布');
      }
      break;
    }
    default: break;
  }
}

/** 驳回后的业务回退 */
function rejectBusiness(objectType, objectId, flowId, operatorId, comment) {
  switch (objectType) {
    case 'assignment': {
      const ta = db.prepare('SELECT status FROM training_assignment WHERE id=?').get(objectId);
      if (ta && ta.status === 'pending') {
        db.prepare('UPDATE training_assignment SET status=? WHERE id=?').run('pending', objectId);
        logEvent('training_assignment', objectId, 'approval_rejected', operatorId, 'pending', 'pending', comment || '审批驳回');
      }
      break;
    }
    case 'learning_demand': {
      const d = db.prepare('SELECT status FROM learning_demand WHERE id=?').get(objectId);
      if (d && (d.status === 'biz_pending' || d.status === 'unit_checked' || d.status === 'waiting')) {
        db.prepare('UPDATE learning_demand SET status=? WHERE id=?').run('biz_pending', objectId);
        logEvent('learning_demand', objectId, 'approval_rejected', operatorId, d.status, 'biz_pending', comment || '审批驳回');
      }
      break;
    }
    case 'assessment': {
      const a = db.prepare('SELECT status, review_status FROM assessment WHERE id=?').get(objectId);
      if (a && a.review_status === 'pending') {
        db.prepare(`UPDATE assessment SET review_status='corrected' WHERE id=?`).run(objectId);
        logEvent('assessment', objectId, 'approval_rejected', operatorId, a.review_status, 'corrected', comment || '审批驳回');
      }
      break;
    }
    case 'capability_version': {
      const v = db.prepare('SELECT status FROM capability_version WHERE id=?').get(objectId);
      if (v && v.status === 'auditing') {
        db.prepare(`UPDATE capability_version SET status='draft' WHERE id=?`).run(objectId);
        logEvent('capability_version', String(objectId), 'approval_rejected', operatorId, 'auditing', 'draft', comment || '审批驳回');
      }
      break;
    }
    default: break;
  }
}

/** 便利：员工是否有组织管理员/统筹类角色（用于前端控制发起入口） */
export function canInitiate(roles) {
  const R = new Set(roles || []);
  return R.has('system_admin') || R.has('coordinator') || R.has('business') || R.has('unit_admin');
}
