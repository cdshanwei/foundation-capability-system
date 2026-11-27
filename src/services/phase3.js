/**
 * 三期服务：应用与激励闭环
 * 对应设计方案 12.1 第三阶段：
 *  - 知识成果（成果单元：编码、关联能力版本、作者/审核/状态/版本、试用证据）
 *  - 岗位应用复评闭环（pending → confirmed/extension/reassess，任务 verification 才 completed）
 *  - 激励政策与测算（培养/带教/应用/成果，测算 → 审核 → 发放 → 冲正，幂等防重复支付）
 *  - 管理指标（方案 11：八项管理指标 + 可下钻）
 */
import { db, withTransaction } from '../db/database.js';
import { logEvent, assertNoConflict } from './auth.js';

// ============================================================
// 一、知识成果
// ============================================================

export function listKnowledge({ status, capabilityId, authorId, keyword } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('k.status=?'); params.push(status); }
  if (capabilityId) { conds.push('k.capability_id=?'); params.push(capabilityId); }
  if (authorId) { conds.push('k.author_id=?'); params.push(authorId); }
  if (keyword) {
    conds.push('(k.title LIKE ? OR k.summary LIKE ? OR k.scope LIKE ?)');
    const kw = `%${keyword}%`; params.push(kw, kw, kw);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT k.*, c.name AS cap_name, c.code AS cap_code, e.name AS author_name, rv.name AS reviewer_name
    FROM knowledge_asset k
    LEFT JOIN capability c ON c.id=k.capability_id
    LEFT JOIN employee e ON e.id=k.author_id
    LEFT JOIN employee rv ON rv.id=k.reviewer_id
    ${where}
    ORDER BY k.created_at DESC
  `).all(...params);
}

export function createKnowledge({ title, kind, capabilityId, grade, authorId, scope, summary, fileName, versionNo = 'V1', operatorId }) {
  return withTransaction(() => {
    const id = genId('KN');
    let versionId = null;
    if (capabilityId) {
      const ver = db.prepare(`SELECT id FROM capability_version WHERE capability_id=? AND grade=? AND status='published' ORDER BY id DESC LIMIT 1`).get(capabilityId, grade || null);
      versionId = ver ? ver.id : null;
    }
    db.prepare(`
      INSERT INTO knowledge_asset (id,title,kind,capability_id,version_id,grade,author_id,scope,summary,file_name,status,version_no)
      VALUES (?,?,?,?,?,?,?,?,?,?,'draft',?)
    `).run(id, title, kind, capabilityId || null, versionId, grade || '', authorId || null, scope || '', summary || '', fileName || '', versionNo);
    logEvent('knowledge_asset', id, 'create', operatorId, null, 'draft', '');
    return { id, status: 'draft' };
  });
}

/** 成果状态流转：draft → prof_review → trial → published；修订/停用 */
export function transitionKnowledge(id, to, operatorId, reason = '') {
  return withTransaction(() => {
    const k = db.prepare('SELECT * FROM knowledge_asset WHERE id=?').get(id);
    if (!k) throw new Error('成果不存在');
    const allowed = {
      draft: ['prof_review'],
      prof_review: ['trial', 'draft'],
      trial: ['published', 'prof_review'],
      published: ['revised', 'disabled'],
      revised: ['published', 'disabled'],
      disabled: ['published', 'draft'],
    }[k.status] || [];
    if (!allowed.includes(to)) throw new Error(`成果状态（${k.status}）不允许流转到 ${to}`);
    if (to === 'published') {
      db.prepare(`UPDATE knowledge_asset SET status=?, published_at=datetime('now','localtime') WHERE id=?`).run(to, id);
    } else {
      db.prepare(`UPDATE knowledge_asset SET status=?, published_at=NULL, reviewer_id=? WHERE id=?`).run(to, operatorId, id);
    }
    logEvent('knowledge_asset', id, k.status === 'published' ? 'revise' : 'transition', operatorId, k.status, to, reason);
    return { id, status: to };
  });
}

/** 专业审核：填写审核人并推进到试用 */
export function reviewKnowledge(id, { approved, reviewerId, note, operatorId }) {
  return withTransaction(() => {
    const k = db.prepare('SELECT * FROM knowledge_asset WHERE id=?').get(id);
    if (!k) throw new Error('成果不存在');
    if (k.status !== 'prof_review') throw new Error(`成果状态（${k.status}）不可审核`);
    assertNoConflict('approve', { operatorId, submitterId: k.author_id });
    if (approved) {
      db.prepare(`UPDATE knowledge_asset SET status='trial', reviewer_id=? WHERE id=?`).run(reviewerId || operatorId, id);
      logEvent('knowledge_asset', id, 'prof_approve', operatorId, 'prof_review', 'trial', note || '专业审核通过');
    } else {
      db.prepare(`UPDATE knowledge_asset SET status='draft', reviewer_id=? WHERE id=?`).run(reviewerId || operatorId, id);
      logEvent('knowledge_asset', id, 'prof_reject', operatorId, 'prof_review', 'draft', note || '退回修改');
    }
    return { id, status: approved ? 'trial' : 'draft' };
  });
}

// ============================================================
// 二、岗位应用复评闭环
// ============================================================

export function listApplications({ status, employeeId, capabilityId } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('a.status=?'); params.push(status); }
  if (employeeId) { conds.push('a.employee_id=?'); params.push(employeeId); }
  if (capabilityId) { conds.push('a.capability_id=?'); params.push(capabilityId); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT a.*, c.code, c.name AS cap_name, e.name AS employee_name, cv.version_no,
           (SELECT COUNT(*) FROM evidence ev WHERE ev.object_type='application_review' AND ev.object_id=a.id) AS evidence_count
    FROM application_review a
    JOIN capability c ON c.id=a.capability_id
    JOIN employee e ON e.id=a.employee_id
    LEFT JOIN capability_version cv ON cv.id=a.version_id
    ${where}
    ORDER BY a.created_at DESC
  `).all(...params);
}

/**
 * 登记应用验证（学员/导师提交）并推进任务：
 *  - confirmed：应用证据充分，任务 verification → completed，档案 latest_use 更新
 *  - extension：应用期延长（任务仍在 verification）
 *  - reassess：应用后仍不达标 → 任务回 ready_to_assess（重新考核）
 */
export function recordApplication({ employeeId, capabilityId, versionId, grade, project, evidenceDesc, assignmentId, operatorId, decision = 'confirmed' }) {
  return withTransaction(() => {
    // versionId 缺省时自动解析：同一能力+等级的最新已发布版本
    let vId = versionId;
    if (!vId && capabilityId && grade) {
      const ver = db.prepare(`SELECT id FROM capability_version WHERE capability_id=? AND grade=? AND status='published' ORDER BY id DESC LIMIT 1`).get(capabilityId, grade);
      vId = ver ? ver.id : null;
    }
    if (!vId) throw new Error('缺少版本信息（未找到该能力等级的已发布版本）');
    const id = genId('AR');
    db.prepare(`
      INSERT INTO application_review (id, employee_id, capability_id, version_id, grade, project, evidence_desc, assignment_id, status, reviewed_at)
      VALUES (?,?,?,?,?,?,?,?,'pending',datetime('now','localtime'))
    `).run(id, employeeId, capabilityId, vId, grade, project || '', evidenceDesc || '', assignmentId || null);
    logEvent('application_review', id, 'create', operatorId, null, 'pending', '提交应用验证');

    // 若绑定任务且处于待应用验证 → 按决策推进任务
    if (assignmentId) {
      const ta = db.prepare('SELECT status FROM training_assignment WHERE id=?').get(assignmentId);
      if (ta && ta.status === 'verification') {
        if (decision === 'confirmed') {
          db.prepare(`UPDATE training_assignment SET status='completed' WHERE id=?`).run(assignmentId);
          logEvent('training_assignment', assignmentId, 'complete', operatorId, 'verification', 'completed', '应用验证通过');
        } else if (decision === 'reassess') {
          db.prepare(`UPDATE training_assignment SET status='ready_to_assess' WHERE id=?`).run(assignmentId);
          logEvent('training_assignment', assignmentId, 'to_reassess', operatorId, 'verification', 'ready_to_assess', '应用验证不达标，重新考核');
        }
        // extension 保持 verification
      }
      // 档案最近应用写回
      db.prepare(`
        UPDATE employee_capability SET latest_use=datetime('now','localtime')
        WHERE employee_id=? AND capability_id=? AND grade=?
      `).run(employeeId, capabilityId, grade);
    }
    return { id, status: 'pending' };
  });
}

/** 审核应用复评：确认/续期/重新考核 */
export function reviewApplication(id, { decision, reviewerId, note, operatorId }) {
  return withTransaction(() => {
    const a = db.prepare('SELECT * FROM application_review WHERE id=?').get(id);
    if (!a) throw new Error('应用复评不存在');
    if (a.status !== 'pending') throw new Error(`复评状态（${a.status}）不可审核`);
    if (!['confirmed', 'extension', 'reassess'].includes(decision)) throw new Error('未知复评决策');

    db.prepare(`
      UPDATE application_review SET status=?, reviewer_id=?, reviewed_at=datetime('now','localtime')
      WHERE id=?
    `).run(decision, reviewerId || operatorId, id);
    logEvent('application_review', id, 'review', operatorId, 'pending', decision, note || '');

    // 复评决策联动任务（若该应用绑定任务且处于待验证）
    if (a.assignment_id) {
      const ta = db.prepare('SELECT status FROM training_assignment WHERE id=?').get(a.assignment_id);
      if (ta && ta.status === 'verification') {
        if (decision === 'confirmed') {
          db.prepare(`UPDATE training_assignment SET status='completed' WHERE id=?`).run(a.assignment_id);
          logEvent('training_assignment', a.assignment_id, 'complete', operatorId, 'verification', 'completed', '应用复评确认通过');
        } else if (decision === 'reassess') {
          db.prepare(`UPDATE training_assignment SET status='ready_to_assess' WHERE id=?`).run(a.assignment_id);
          logEvent('training_assignment', a.assignment_id, 'to_reassess', operatorId, 'verification', 'ready_to_assess', '应用复评要求重新考核');
        }
      }
    }
    return { id, status: decision };
  });
}

// ============================================================
// 三、激励政策与发放
// ============================================================

export function listPolicies({ status } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('status=?'); params.push(status); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`SELECT * FROM incentive_policy ${where} ORDER BY id DESC`).all(...params);
}

export function createPolicy({ code, name, type, calcRule, amount, unit, budget, effectiveFrom, effectiveTo, owner, operatorId }) {
  return withTransaction(() => {
    const dup = db.prepare('SELECT id FROM incentive_policy WHERE code=?').get(code);
    if (dup) throw new Error('激励政策编码已存在');
    db.prepare(`
      INSERT INTO incentive_policy (code,name,type,calc_rule,amount,unit,budget,status,effective_from,effective_to,owner)
      VALUES (?,?,?,?,?,?,?,'draft',?,?,?)
    `).run(code, name, type, calcRule || '', amount || 0, unit || '元', budget || 0, effectiveFrom || null, effectiveTo || null, owner || '');
    logEvent('incentive_policy', String(db.prepare('SELECT last_insert_rowid() r').get().r), 'create', operatorId, null, 'draft', '');
    return { ok: true };
  });
}

export function transitionPolicy(id, to, operatorId, reason = '') {
  return withTransaction(() => {
    const p = db.prepare('SELECT * FROM incentive_policy WHERE id=?').get(id);
    if (!p) throw new Error('政策不存在');
    const allowed = { draft: ['published'], published: ['disabled'], disabled: ['published'] }[p.status] || [];
    if (!allowed.includes(to)) throw new Error(`政策状态（${p.status}）不允许流转到 ${to}`);
    db.prepare(`UPDATE incentive_policy SET status=? WHERE id=?`).run(to, id);
    logEvent('incentive_policy', String(id), 'transition', operatorId, p.status, to, reason);
    return { id, status: to };
  });
}

/**
 * 激励测算（幂等防重复支付）：
 *  - 同一 来源类型+来源对象 只允许一条有效激励（pending/estimated/sent/approved/paid 视为有效）
 *  - 重复提交返回既有记录（duplicate_of），不产生新支付
 */
export function estimateClaim({ policyId, employeeId, sourceType, sourceId, operatorId }) {
  return withTransaction(() => {
    const policy = db.prepare('SELECT * FROM incentive_policy WHERE id=?').get(policyId);
    if (!policy) throw new Error('政策不存在');
    if (policy.status !== 'published') throw new Error('政策未生效，不可测算激励');

    // 幂等：命中已存在有效记录 → 原样返回（9.2 重复奖励提交/回传不重复生成支付）
    const existing = db.prepare(`
      SELECT * FROM incentive_claim WHERE source_type=? AND source_id=? AND status NOT IN ('rejected','reversed')
      ORDER BY id LIMIT 1
    `).get(sourceType, sourceId);
    if (existing) {
      return { id: existing.id, status: existing.status, duplicate: true, amount: existing.amount };
    }

    // 依据来源计算金额（规则：考核通过→政策标准额；应用复评确认→标准额；成果发布→标准额；导师带教→按任务数×标准额）
    let amount = policy.amount;
    let calcDetail = `${policy.name}：标准额 ${policy.amount} ${policy.unit}`;
    const source = resolveSource(sourceType, sourceId);
    if (source) {
      calcDetail += `（${source}）`;
    }

    const id = genId('INC');
    db.prepare(`
      INSERT INTO incentive_claim (id,policy_id,employee_id,source_type,source_id,amount,calc_detail,status)
      VALUES (?,?,?,?,?,?,?,'estimated')
    `).run(id, policyId, employeeId, sourceType, sourceId, amount, calcDetail);
    logEvent('incentive_claim', id, 'estimate', operatorId, null, 'estimated', calcDetail);
    return { id, status: 'estimated', amount, duplicate: false };
  });
}

function resolveSource(sourceType, sourceId) {
  try {
    if (sourceType === 'assessment') {
      const a = db.prepare('SELECT id, total_score FROM assessment WHERE id=?').get(sourceId);
      return a ? `考核单 ${sourceId}（总分 ${a.total_score}）` : null;
    }
    if (sourceType === 'app_review') {
      const a = db.prepare('SELECT id FROM application_review WHERE id=?').get(sourceId);
      return a ? `应用复评 ${sourceId}` : null;
    }
    if (sourceType === 'knowledge') {
      const k = db.prepare('SELECT id, title FROM knowledge_asset WHERE id=?').get(sourceId);
      return k ? `知识成果 ${k.title}` : null;
    }
    if (sourceType === 'mentor') {
      const a = db.prepare('SELECT id FROM training_assignment WHERE id=?').get(sourceId);
      return a ? `导师带教任务 ${sourceId}` : null;
    }
  } catch { /* 忽略解析错误 */ }
  return null;
}

/** 激励送审：estimated → sent */
export function sendClaim(id, operatorId) {
  return withTransaction(() => {
    const c = db.prepare('SELECT * FROM incentive_claim WHERE id=?').get(id);
    if (!c) throw new Error('激励记录不存在');
    if (c.status !== 'estimated') throw new Error(`激励状态（${c.status}）不可送审`);
    db.prepare(`UPDATE incentive_claim SET status='sent' WHERE id=?`).run(id);
    logEvent('incentive_claim', id, 'send', operatorId, 'estimated', 'sent', '');
    return { id, status: 'sent' };
  });
}

/** 激励审核：sent → approved / rejected */
export function reviewClaim(id, { approved, reviewerId, note, operatorId }) {
  return withTransaction(() => {
    const c = db.prepare('SELECT * FROM incentive_claim WHERE id=?').get(id);
    if (!c) throw new Error('激励记录不存在');
    if (c.status !== 'sent') throw new Error('只能审核已送审的激励');
    const to = approved ? 'approved' : 'rejected';
    db.prepare(`UPDATE incentive_claim SET status=?, reviewed_by=?, reviewed_at=datetime('now','localtime') WHERE id=?`)
      .run(to, reviewerId || operatorId, id);
    logEvent('incentive_claim', id, approved ? 'approve' : 'reject', operatorId, 'sent', to, note || '');
    return { id, status: to };
  });
}

/** 发放批次登记：approved → paid（含外部回执单号） */
export function markPaid(id, { batch, externalRef, operatorId }) {
  return withTransaction(() => {
    const c = db.prepare('SELECT * FROM incentive_claim WHERE id=?').get(id);
    if (!c) throw new Error('激励记录不存在');
    if (c.status !== 'approved') throw new Error('只能发放已批准的激励');
    if (!batch && !externalRef) throw new Error('缺少发放批次或外部回执单号');
    db.prepare(`UPDATE incentive_claim SET status='paid', payment_batch=?, external_ref=? WHERE id=?`)
      .run(batch || '', externalRef || '', id);
    logEvent('incentive_claim', id, 'paid', operatorId, 'approved', 'paid', `批次 ${batch || ''} 回执 ${externalRef || ''}`);
    return { id, status: 'paid' };
  });
}

/** 冲正：paid → reversed（保留审计，不物理删除） */
export function reverseClaim(id, { reason, operatorId }) {
  return withTransaction(() => {
    const c = db.prepare('SELECT * FROM incentive_claim WHERE id=?').get(id);
    if (!c) throw new Error('激励记录不存在');
    if (c.status !== 'paid') throw new Error('只能冲正已发放的激励');
    db.prepare(`UPDATE incentive_claim SET status='reversed' WHERE id=?`).run(id);
    logEvent('incentive_claim', id, 'reverse', operatorId, 'paid', 'reversed', reason || '冲正');
    return { id, status: 'reversed' };
  });
}

export function listClaims({ status, employeeId, sourceType } = {}) {
  const conds = [];
  const params = [];
  if (status) { conds.push('c.status=?'); params.push(status); }
  if (employeeId) { conds.push('c.employee_id=?'); params.push(employeeId); }
  if (sourceType) { conds.push('c.source_type=?'); params.push(sourceType); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return db.prepare(`
    SELECT c.*, p.name AS policy_name, p.code AS policy_code, p.type AS policy_type, e.name AS employee_name
    FROM incentive_claim c
    JOIN incentive_policy p ON p.id=c.policy_id
    JOIN employee e ON e.id=c.employee_id
    ${where}
    ORDER BY c.created_at DESC
  `).all(...params);
}

// ============================================================
// 四、管理指标（方案 11）
// ============================================================

/**
 * 八项管理指标：
 * 1. 能力缺口（需求在途数 / 目录能力数）
 * 2. 导师供给覆盖率（有导师供给的能力 / 已发布能力）
 * 3. 需求匹配率（已立项+培养中任务对应需求 / 待匹配+已立项需求）
 * 4. 首次考核通过率（首次考核通过 / 全部首次考核）
 * 5. 独立应用验证率（完成应用验证的任务 / 考核通过待验证任务）
 * 6. 导师培养效果（考核通过学员任务数 / 导师带教任务数）
 * 7. 成果复用（引用知识的任务数——二期以 published 成果数近似）
 * 8. 关键岗位接续（job_gap 需求已立项占比）
 */
export function managementMetrics() {
  const c = (sql, ...p) => db.prepare(sql).get(...p);

  const capabilityCount = c('SELECT COUNT(*) c FROM capability').c;
  const publishedCap = c("SELECT COUNT(*) c FROM capability WHERE status='published'").c;
  const demandInFlight = c("SELECT COUNT(*) c FROM learning_demand WHERE status IN ('draft','unit_pending','biz_pending','waiting','assigned')").c;
  const mentorCovered = c(`
    SELECT COUNT(DISTINCT m.capability_id) c FROM mentor_qualification m
    WHERE m.status='verified' AND m.capability_id IN (SELECT id FROM capability WHERE status='published')`).c;
  const matchedDemand = c(`SELECT COUNT(*) c FROM learning_demand WHERE status IN ('waiting','assigned')`).c;
  const matchedTasks = c(`SELECT COUNT(*) c FROM training_assignment`).c;

  const firstAssess = db.prepare(`
    SELECT a.* FROM assessment a
    JOIN employee_capability ec ON ec.assessment_id=a.id
  `).all(); // 二期：assessment 无 is_first 标记，用 有档案关联 近似"首次"
  const firstPassed = firstAssess.filter(a => a.passed).length;

  const doneVerify = c(`SELECT COUNT(*) c FROM training_assignment WHERE status='completed'`).c;
  const needVerify = c(`SELECT COUNT(*) c FROM training_assignment WHERE status IN ('verification','completed')`).c;
  const tasksTotal = c(`SELECT COUNT(*) c FROM training_assignment`).c;
  const taskPassed = c(`SELECT COUNT(*) c FROM training_assignment ta JOIN assessment a ON a.assignment_id=ta.id WHERE a.passed=1`).c;
  const publishedKnowledge = c(`SELECT COUNT(*) c FROM knowledge_asset WHERE status='published'`).c;
  const jobGapDemand = c(`SELECT COUNT(*) c FROM learning_demand WHERE need_type='job_gap'`).c;
  const jobGapMatched = c(`SELECT COUNT(*) c FROM learning_demand WHERE need_type='job_gap' AND status IN ('waiting','assigned')`).c;

  const safe = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 10 : 0);

  return [
    { key: 'cap_gap', name: '能力缺口', desc: '在途需求数 / 能力总目录', now: demandInFlight, base: capabilityCount, value: safe(demandInFlight, capabilityCount), unit: '项' },
    { key: 'mentor_coverage', name: '导师供给覆盖率', desc: '有导师供给的能力 / 已发布能力', now: mentorCovered, base: publishedCap, value: safe(mentorCovered, publishedCap), unit: '个' },
    { key: 'demand_matched', name: '需求匹配率', desc: '已立项对应需求 / 全部在途需求', now: matchedDemand, base: Math.max(1, demandInFlight), value: safe(matchedDemand, Math.max(1, demandInFlight)), unit: '项' },
    { key: 'first_pass', name: '首次考核通过率', desc: '首次考核通过 / 全部首次考核', now: firstPassed, base: firstAssess.length, value: safe(firstPassed, firstAssess.length), unit: '单' },
    { key: 'apply_verified', name: '独立应用验证率', desc: '已完成应用验证任务 / 需验证任务', now: doneVerify, base: needVerify, value: safe(doneVerify, needVerify), unit: '个' },
    { key: 'mentor_effect', name: '导师培养效果', desc: '考核通过学员任务 / 全部带教任务', now: taskPassed, base: tasksTotal, value: safe(taskPassed, tasksTotal), unit: '个' },
    { key: 'knowledge_reuse', name: '成果复用', desc: '已发布成果数（知识资产沉淀）', now: publishedKnowledge, base: Math.max(1, publishedKnowledge), value: safe(publishedKnowledge, Math.max(1, publishedKnowledge)), unit: '篇' },
    { key: 'job_gap_cover', name: '关键岗位接续覆盖', desc: 'job_gap 需求已可匹配 / job_gap 需求总数', now: jobGapMatched, base: jobGapDemand, value: safe(jobGapMatched, jobGapDemand), unit: '项' },
  ];
}

function genId(codePrefix) {
  const d = new Date();
  const y = d.getFullYear();
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = Math.floor(Math.random() * 900 + 100);
  return `${codePrefix}${y}-${md}-${rand}`;
}
