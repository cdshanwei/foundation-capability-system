/**
 * 看板与统计
 * 对应设计方案 12.2 管理看板、以及"系统能持续回答六个问题"。
 */
import { db } from '../db/database.js';

export function dashboardStats({ orgId } = {}) {
  const orgCond = orgId ? 'WHERE org_id=?' : '';
  const params = orgId ? [orgId] : [];

  const q = (sql, p = params, one = true) => {
    const rows = db.prepare(sql).all(...p);
    return one ? (rows[0] || {}) : rows;
  };

  const capacitySummary = db.prepare(`
    SELECT COUNT(*) mentor_count, COALESCE(SUM(total_slots),0) total_capacity
    FROM mentor_availability
  `).get();

  const capByStatus = db.prepare(`SELECT status, COUNT(*) c FROM capability GROUP BY status`).all();
  const mentorByStatus = db.prepare(`SELECT status, COUNT(*) c FROM mentor_qualification GROUP BY status`).all();
  const demandByStatus = db.prepare(`SELECT status, COUNT(*) c FROM learning_demand GROUP BY status`).all();
  const taskByStatus = db.prepare(`SELECT status, COUNT(*) c FROM training_assignment GROUP BY status`).all();
  const qualificationByStatus = db.prepare(`SELECT status, COUNT(*) c FROM employee_capability GROUP BY status`).all();

  return {
    org: { org_id: orgId || null, title: orgId ? orgName(orgId) : '全公司' },
    summary: {
      capability_count: db.prepare('SELECT COUNT(*) c FROM capability').get().c,
      published_capability: db.prepare("SELECT COUNT(*) c FROM capability WHERE status='published'").get().c,
      employee_count: db.prepare('SELECT COUNT(*) c FROM employee WHERE status=\'active\'').get().c,
      mentor_count: capacitySummary.mentor_count,
      capacity_total: capacitySummary.total_capacity,
      demand_count: db.prepare('SELECT COUNT(*) c FROM learning_demand').get().c,
      waiting_demand: db.prepare("SELECT COUNT(*) c FROM learning_demand WHERE status='waiting'").get().c,
      assignment_count: db.prepare('SELECT COUNT(*) c FROM training_assignment').get().c,
      active_assignment: db.prepare("SELECT COUNT(*) c FROM training_assignment WHERE status IN ('confirmed','in_progress','ready_to_assess','remedial','verification')").get().c,
      verified_capability_records: db.prepare("SELECT COUNT(*) c FROM employee_capability WHERE status='verified'").get().c,
      assessment_count: db.prepare('SELECT COUNT(*) c FROM assessment').get().c,
      passed_assessment: db.prepare("SELECT COUNT(*) c FROM assessment WHERE passed=1 AND status='submitted'").get().c,
    },
    breakdowns: {
      capability_by_status: capByStatus,
      mentor_by_status: mentorByStatus,
      demand_by_status: demandByStatus,
      task_by_status: taskByStatus,
      qualification_by_status: qualificationByStatus,
    },
    // 六个问题的直接读数
    six_questions: {
      need_what: { label: '公司需要什么能力', total: db.prepare('SELECT COUNT(*) c FROM capability').get().c, published: db.prepare("SELECT COUNT(*) c FROM capability WHERE status='published'").get().c },
      who_has: { label: '当前谁具备', verified: db.prepare("SELECT COUNT(*) c FROM employee_capability WHERE status='verified'").get().c },
      gap_where: { label: '缺口在哪里', demands: db.prepare("SELECT COUNT(*) c FROM learning_demand WHERE status IN ('draft','unit_pending','biz_pending','waiting','assigned')").get().c },
      who_can_teach: { label: '谁能够培养', verified_mentors: db.prepare("SELECT COUNT(DISTINCT employee_id) c FROM mentor_qualification WHERE status='verified'").get().c },
      prove_effective: { label: '如何证明培养有效', passed: db.prepare("SELECT COUNT(*) c FROM assessment WHERE passed=1").get().c },
      used_for_stuff: { label: '如何用于岗位、项目和激励', applications: db.prepare("SELECT COUNT(*) c FROM application_review WHERE status='confirmed'").get().c },
    },
  };
}

function orgName(id) {
  const o = db.prepare('SELECT name FROM organization WHERE id=?').get(id);
  return o ? o.name : id;
}

export function workflowEvents({ objectType, objectId, limit = 50 } = {}) {
  const conds = [];
  const params = [];
  if (objectType) { conds.push('object_type=?'); params.push(objectType); }
  if (objectId) { conds.push('object_id=?'); params.push(objectId); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT w.*, e.name AS operator_name
    FROM workflow_event w LEFT JOIN employee e ON e.id=w.operator_id
    ${where} ORDER BY w.id DESC LIMIT ?
  `).all(...params, limit);
}
