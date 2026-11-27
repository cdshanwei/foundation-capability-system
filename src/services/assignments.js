/**
 * 培养任务服务
 * 对应设计方案 3.5 / 4.2：
 *  - 每个任务含 需求ID、主导师、协同导师、学员、能力及标准版本、起止、实战任务、考核安排、岗位应用、预算
 *  - 默认一名学员一项能力一个任务；团体课程可被多个任务引用
 *  - 多导师分工明确，贡献比例立项时约定，调整留痕，总比例100%
 *  - 状态机：pending拟安排→confirmed待确认→in_progress培养中→ready_to_assess待考核→remedial补训/verification待应用验证→completed已完成/cancelled取消
 *  - 取消释放未来资源预留，历史保留不可简单删除
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent } from './auth.js';

const ASSIGN_STATUS = ['pending', 'confirmed', 'in_progress', 'ready_to_assess', 'remedial', 'verification', 'completed', 'cancelled'];

function genId(prefix) {
  const d = new Date();
  const y = d.getFullYear();
  const rand = Math.floor(Math.random() * 900 + 100);
  return `${prefix}${y}-${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${rand}`;
}

/** 需求查重（3.4：重复或相近需求归并，不重复创建培养任务） */
export const findDuplicateDemand = (employeeId, capabilityId, grade) =>
  db.prepare(`
    SELECT * FROM learning_demand
    WHERE employee_id=? AND capability_id=? AND target_grade=? AND status NOT IN ('withdrawn','merged')
  `).get(employeeId, capabilityId, grade);

/** 创建培养任务（二期简化：从需求直接创建） */
export function createAssignment({ demandId, mentorId, coMentorId, startDate, endDate, materials, practicalTask, operatorId }) {
  return withTransaction(() => {
    const demand = db.prepare(`
      SELECT d.*, c.name AS cap_name
      FROM learning_demand d JOIN capability c ON c.id=d.capability_id
      WHERE d.id=?
    `).get(demandId);
    if (!demand) throw new Error('需求不存在');
    if (demand.status !== 'waiting') throw new Error(`需求状态（${demand.status}）不可立项：需先经单位/业务审核进入待匹配`);

    // 需求去重：同一员工同一能力同等级不允许重复任务（验收场景：同一需求重复导入提示已有记录）
    const dup = findDuplicateDemand(demand.employee_id, demand.capability_id, demand.target_grade);
    if (dup && dup.id !== demandId) {
      throw new Error(`已存在同员工同能力同等级的需求 ${dup.id}，请归并而非重复立项`);
    }

    // 锁定已发布标准版本（培养立项时锁定版本，标准升级不影响在途任务）
    const ver = db.prepare(`
      SELECT * FROM capability_version
      WHERE capability_id=? AND grade=? AND status='published'
    `).get(demand.capability_id, demand.target_grade);
    if (!ver) throw new Error(`目标等级 ${demand.target_grade} 无已发布标准，无法立项`);

    const id = genId('TA');
    db.prepare(`
      INSERT INTO training_assignment
        (id, demand_id, mentor_id, learner_id, capability_id, version_id, grade,
         start_date, end_date, materials, practical_task, status, budget_line)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?)
    `).run(id, demandId, mentorId, demand.employee_id, demand.capability_id, ver.id, demand.target_grade,
           startDate || demand.target_date, endDate || demand.target_date, materials || '', practicalTask || '',
           demand.budget_line || '');

    // 多导师：贡献比例默认主100
    db.prepare(`
      INSERT INTO assignment_mentor (assignment_id, employee_id, role, share) VALUES (?,?,?,?)
    `).run(id, mentorId, 'main', 100);
    if (coMentorId && coMentorId !== mentorId) {
      db.prepare(`
        INSERT INTO assignment_mentor (assignment_id, employee_id, role, share) VALUES (?,?,?,?)
      `).run(id, coMentorId, 'co', 0);
    }

    // 资源预留（pending），有效期 = 确认截止
    db.prepare(`
      INSERT INTO resource_reservation (mentor_id, assignment_id, start_date, end_date, status, expire_at)
      VALUES (?,?,?,?,'pending', datetime('now','localtime','+7 days'))
    `).run(mentorId, id, startDate || demand.target_date, endDate || demand.target_date);

    logEvent('training_assignment', id, 'create', operatorId, null, 'pending', `from demand ${demandId}`);
    return { id, version_id: ver.id, version_no: ver.version_no, grade: ver.grade, status: 'pending' };
  });
}

/** 状态流转（带白名单与补训/取消例外） */
export function transitionAssignment(id, to, operatorId, reason = '') {
  return withTransaction(() => {
    const ta = db.prepare('SELECT * FROM training_assignment WHERE id=?').get(id);
    if (!ta) throw new Error('任务不存在');

    const allowed = {
      pending: ['confirmed', 'cancelled'],
      confirmed: ['in_progress', 'cancelled'],
      in_progress: ['ready_to_assess', 'remedial', 'cancelled'],
      ready_to_assess: ['verification', 'remedial', 'completed'],
      remedial: ['in_progress', 'ready_to_assess', 'cancelled'],
      verification: ['completed', 'remedial'],
      completed: [],
      cancelled: [],
    };
    if (!(allowed[ta.status] || []).includes(to)) {
      throw new Error(`状态不允许 ${ta.status} → ${to}（状态不能手工任意跳转）`);
    }

    db.prepare('UPDATE training_assignment SET status=? WHERE id=?').run(to, id);

    // 取消：释放未来资源预留
    if (to === 'cancelled') {
      db.prepare(`
        UPDATE resource_reservation SET status='released' WHERE assignment_id=? AND status IN ('pending','confirmed')
      `).run(id);
      db.prepare('UPDATE learning_demand SET status=? WHERE id=?').run('waiting', ta.demand_id);
    }
    // 待应用验证：若任务来自真实项目，任务本身完成过程需要岗位应用证据（二期通过 application_review 补充）
    logEvent('training_assignment', id, 'transition', operatorId, ta.status, to, reason);
    return { id, from: ta.status, to };
  });
}

/** 查询任务列表（支持按角色/状态过滤） */
export function listAssignments({ mentorId, learnerId, status, capabilityId } = {}) {
  const conds = [];
  const params = [];
  if (mentorId) { conds.push('ta.mentor_id=?'); params.push(mentorId); }
  if (learnerId) { conds.push('ta.learner_id=?'); params.push(learnerId); }
  if (status) { conds.push('ta.status=?'); params.push(status); }
  if (capabilityId) { conds.push('ta.capability_id=?'); params.push(capabilityId); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT ta.*, c.code, c.name AS cap_name, cv.version_no,
           m.name AS mentor_name, l.name AS learner_name,
           d.target_date AS demand_target
    FROM training_assignment ta
    JOIN capability c ON c.id=ta.capability_id
    JOIN capability_version cv ON cv.id=ta.version_id
    JOIN employee m ON m.id=ta.mentor_id
    JOIN employee l ON l.id=ta.learner_id
    JOIN learning_demand d ON d.id=ta.demand_id
    ${where}
    ORDER BY ta.created_at DESC
  `).all(...params);
}

export function getAssignment(id) {
  return db.prepare(`
    SELECT ta.*, c.code, c.name AS cap_name, cv.version_no,
           m.name AS mentor_name, l.name AS learner_name
    FROM training_assignment ta
    JOIN capability c ON c.id=ta.capability_id
    JOIN capability_version cv ON cv.id=ta.version_id
    JOIN employee m ON m.id=ta.mentor_id
    JOIN employee l ON l.id=ta.learner_id
    WHERE ta.id=?
  `).get(id);
}
