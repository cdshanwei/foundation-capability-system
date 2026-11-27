/**
 * 导师匹配与容量控制
 * 对应设计方案 4.1 导师匹配规则：
 *  - 硬性筛选：能力相符、等级覆盖、标准版本等效、资格有效、作业许可、时段重合、容量允许、无回避冲突
 *  - 通过后可解释排序：同专业项目经验、时间适配、带教记录、跨单位成本
 *  - 展示每项匹配理由及未满足条件，不使用不可解释的综合分替代业务判断
 *  - 资源预留有效期，超期自动释放；确认操作在事务内复查并锁定容量，防并发超配
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent, assertNoConflict } from './auth.js';

const GRADE_ORDER = { L1: 1, L2: 2, L3: 3 };

/** 计算当前导师在建名额（容量在所有能力间共享，不累加）
 *  只有 confirmed 预留实际占位；pending 仅作意向窗口保护，不计入占用。
 */
export function countActiveSlots(mentorId, { excludeAssignmentId } = {}) {
  const rows = db.prepare(`
    SELECT rr.status, rr.assignment_id, ta.status AS ta_status
    FROM resource_reservation rr
    JOIN training_assignment ta ON ta.id = rr.assignment_id
    WHERE rr.mentor_id = ? AND rr.status = 'confirmed'
  `).all(mentorId);
  let count = rows.filter(r => {
    if (r.assignment_id === excludeAssignmentId) return false; // 排除自身（重确认场景）
    return !['cancelled', 'completed'].includes(r.ta_status);
  }).length;
  return count;
}

/**
 * 容量检查：目标导师是否还能接收新任务。
 * @param {string} mentorId 导师
 * @param {string|null} excludeAssignmentId 排除的任务（重确认/更新场景）
 * @returns {{ ok: boolean, used: number, total: number }}
 */
export function checkCapacity(mentorId, excludeAssignmentId = null) {
  const total = getMentorCapacity(mentorId);
  const used = countActiveSlots(mentorId, { excludeAssignmentId });
  return { ok: used < total, used, total };
}

/** 获取导师共享容量上限 */
export function getMentorCapacity(mentorId) {
  const row = db.prepare('SELECT total_slots FROM mentor_availability WHERE employee_id=?').get(mentorId);
  return row ? row.total_slots : 0;
}

export function isMentorAvailable(mentorId, learnerId, capabilityId, grade, fromDate, toDate) {
  const problems = [];

  // 1. 资格：有效 + 该能力 + 等级覆盖
  const qual = db.prepare(`
    SELECT mq.*, cv.grade AS cert_grade, cv.status AS ver_status, cv.valid_years
    FROM mentor_qualification mq
    JOIN capability_version cv ON cv.id = mq.version_id
    WHERE mq.employee_id=? AND mq.capability_id=? AND mq.status='verified'
  `).all(mentorId, capabilityId);

  if (qual.length === 0) {
    problems.push({ item: '导师资格', ok: false, detail: '该能力无有效导师资格' });
    return { ok: false, problems };
  }
  const teachable = new Set();
  for (const q of qual) {
    for (const g of JSON.parse(q.teachable_grades || '[]')) teachable.add(g);
  }
  const canTeach = [...teachable].some(g => GRADE_ORDER[g] >= GRADE_ORDER[grade]);
  if (!canTeach) {
    problems.push({ item: '等级覆盖', ok: false, detail: `导师可教等级有限：${[...teachable].join('/')}，不覆盖 ${grade}` });
  }

  // 2. 版本等效：培养使用的版本需在导师资格版本或可覆盖版本集合内（简化：全部 published 版本视为等效）
  const ver = db.prepare('SELECT * FROM capability_version WHERE capability_id=? AND grade=? AND status=\'published\'').get(capabilityId, grade);
  const versionOk = !!ver;
  if (!versionOk) {
    problems.push({ item: '标准版本', ok: false, detail: '目标等级无已发布标准版本' });
  }

  // 3. 作业许可/前置：导师能力覆盖目标等级（已在等级覆盖体现），学员前置资格检查放在需求侧

  // 4. 时段重合
  const avail = db.prepare('SELECT * FROM mentor_availability WHERE employee_id=?').get(mentorId);
  const timeOk = avail && (!avail.period_start || !fromDate || fromDate >= avail.period_start) && (!avail.period_end || !toDate || toDate <= avail.period_end);
  if (!timeOk) {
    problems.push({ item: '时段', ok: false, detail: '导师带教时段与培养周期不重合' });
  }

  // 5. 容量：个人容量跨能力共享（确认前不占用，只做候选期检查）
  const cap = checkCapacity(mentorId);
  if (!cap.ok) {
    problems.push({ item: '容量', ok: false, detail: `导师容量已满（${cap.used}/${cap.total}）` });
  }

  // 6. 回避：不指定；配对阶段检查导师≠学员（导师不能教自己）
  if (mentorId === learnerId) {
    problems.push({ item: '回避', ok: false, detail: '导师与学员为同一人' });
  }

  const ok = problems.length === 0;
  return { ok, problems, capacity: { total: cap.total, used: cap.used } };
}

/** 可解释排序打分（仅对通过硬性筛选的候选） */
function scoreCandidate(mentorId, demand) {
  const reasons = [];
  let score = 0;

  // 同专业项目经验：导师所在组织和需求所在组织同业务条线
  const mentor = db.prepare('SELECT org_id FROM employee WHERE id=?').get(mentorId);
  const demandOrg = db.prepare('SELECT parent_id FROM organization WHERE id=?').get(demand.org_id);
  if (mentor && demandOrg) {
    const mOrg = db.prepare('SELECT parent_id FROM organization WHERE id=?').get(mentor.org_id);
    if (mOrg && demandOrg.parent_id && mOrg.parent_id === demandOrg.parent_id) {
      score += 3;
      reasons.push('同专业/业务条线项目经验');
    }
  }

  // 时间适配：带教时段覆盖
  const avail = db.prepare('SELECT * FROM mentor_availability WHERE employee_id=?').get(mentorId);
  if (avail && (!avail.period_end || !demand.target_date || demand.target_date <= avail.period_end)) {
    score += 2;
    reasons.push('时间适配');
  }

  // 带教记录：资格状态与评价次数
  const quals = db.prepare("SELECT COUNT(*) c FROM mentor_qualification WHERE employee_id=? AND status='verified'").get(mentorId);
  if (quals.c > 0) score += 1;

  // 跨单位成本：同单位加分
  if (mentor && mentor.org_id === demand.org_id) {
    score += 2;
    reasons.push('同单位、零跨单位成本');
  } else if (mentor && mentor.org_id) {
    reasons.push('跨单位协作');
  }

  return { score, reasons };
}

/** 为需求匹配候选导师（硬性筛选 + 排序） */
export function matchCandidates(demandId) {
  const demand = db.prepare(`
    SELECT d.*, c.name AS cap_name, e.name AS learner_name, org.name AS demand_org_name
    FROM learning_demand d
    JOIN capability c ON c.id = d.capability_id
    JOIN employee e ON e.id = d.employee_id
    JOIN organization org ON org.id = d.org_id
    WHERE d.id=?
  `).get(demandId);
  if (!demand) throw new Error('需求不存在');

  const mentors = db.prepare(`
    SELECT DISTINCT mq.employee_id AS id, e.name, e.org_id, org.name AS org_name
    FROM mentor_qualification mq
    JOIN employee e ON e.id = mq.employee_id
    JOIN organization org ON org.id = e.org_id
    WHERE mq.capability_id=? AND mq.status='verified'
  `).all(demand.capability_id);

  const candidates = [];
  const rejected = [];
  for (const m of mentors) {
    const chk = isMentorAvailable(m.id, demand.employee_id, demand.capability_id, demand.target_grade, demand.target_date ? null : null, demand.target_date);
    chk._mentor = m;
    if (chk.ok) {
      const s = scoreCandidate(m.id, demand);
      candidates.push({
        mentor_id: m.id,
        mentor_name: m.name,
        org_id: m.org_id,
        org_name: m.org_name,
        score: s.score,
        match_reasons: s.reasons,
        capacity: chk.capacity,
      });
    } else {
      rejected.push({
        mentor_id: m.id,
        mentor_name: m.name,
        org_name: m.org_name,
        unfulfilled: chk.problems.map(p => p.item),
        details: chk.problems.map(p => p.detail),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return {
    demand,
    candidates,
    rejected,
    no_mentor_reason: candidates.length === 0 ? explainNoMentor(rejected) : null,
  };
}

function explainNoMentor(rejected) {
  // 4.1 无合适导师时展示原因：能力供给缺失、资格待核、时间冲突或容量不足
  const reasons = new Set();
  for (const r of rejected) {
    for (const d of r.details || []) {
      if (d.includes('容量')) reasons.add('capacity');
      else if (d.includes('时段')) reasons.add('time');
      else if (d.includes('资格')) reasons.add('qualification');
      else reasons.add('supply');
    }
  }
  const map = {
    supply: '能力供给缺失',
    qualification: '资格待核/未通过',
    time: '时间冲突',
    capacity: '容量不足',
  };
  return [...reasons].map(k => map[k] || k).join('、');
}

/** 确认培养任务（导师/学员/单位三方确认），事务内复查容量防并发超配 */
export function confirmAssignment(assignmentId, operatorId, confirmorRole) {
  return withTransaction(() => {
    const ta = db.prepare('SELECT * FROM training_assignment WHERE id=?').get(assignmentId);
    if (!ta) throw new Error('任务不存在');
    if (!['pending', 'confirmed'].includes(ta.status)) throw new Error(`当前状态（${ta.status}）不可确认`);
    if (ta.status === 'confirmed') return { id: assignmentId, status: 'confirmed', already: true }; // 幂等

    // 事务内复查容量（防两个管理员同时把最后名额分给不同任务），排除自身任务
    const cap = checkCapacity(ta.mentor_id, assignmentId);
    if (!cap.ok) {
      throw new Error(`容量冲突：导师 ${ta.mentor_id} 名额已满（${cap.used}/${cap.total}），请选择其他导师或调整任务`);
    }

    // 回避：主考不得是学员本人（确认阶段仅登记流程）
    assertNoConflict('assess', { assessorId: ta.mentor_id, learnerId: ta.learner_id });

    // 升级状态
    const from = ta.status;
    db.prepare('UPDATE training_assignment SET status=? WHERE id=?').run('confirmed', assignmentId);
    // 预留：已存在则升级为 confirmed（幂等），否则新建
    const existingResv = db.prepare(`
      SELECT id FROM resource_reservation WHERE mentor_id=? AND assignment_id=?
    `).get(ta.mentor_id, assignmentId);
    if (existingResv) {
      db.prepare(`
        UPDATE resource_reservation SET status='confirmed', expire_at=? WHERE id=?
      `).run(ta.end_date || null, existingResv.id);
    } else {
      db.prepare(`
        INSERT INTO resource_reservation (mentor_id, assignment_id, start_date, end_date, status, expire_at)
        VALUES (?,?,?,?,'confirmed',?)
      `).run(ta.mentor_id, assignmentId, ta.start_date, ta.end_date, ta.end_date || null);
    }
    db.prepare('UPDATE learning_demand SET status=? WHERE id=?').run('assigned', ta.demand_id);
    logEvent('training_assignment', assignmentId, 'confirm', operatorId, from, 'confirmed', `确认方：${confirmorRole}`);
    return { id: assignmentId, status: 'confirmed' };
  });
}
