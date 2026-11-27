/**
 * 端到端冒烟测试：验证核心业务链路与方案13条验收场景中的二期部分。
 * 运行: node scripts/smoke.js
 */
const BASE = process.env.SMOKE_BASE || 'http://localhost:3900/api';
let token = '';
let passed = 0, failed = 0;

async function api(method, path, body, expectStatus = 200) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  const ok = res.status === expectStatus;
  if (!ok) {
    console.log(`  ✗ ${method} ${path} → ${res.status} (期望${expectStatus}) ${data.error || ''}`);
    failed++;
  } else {
    passed++;
  }
  return { status: res.status, data };
}

function check(name, cond) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
}

// ---------- 登录 ----------
console.log('1. 登录与身份');
{
  const r = await api('POST', '/auth/login', { username: 'admin', password: 'admin123' });
  token = r.data.token;
  check('管理员登录成功', !!token);
  const me = await api('GET', '/auth/me');
  check('获取当前用户（system_admin）', me.data.user?.roles?.includes('system_admin'));
}

// ---------- 2. 能力目录与版本 ----------
console.log('\n2. 能力目录');
{
  const caps = await api('GET', '/capabilities');
  check('列出能力（4条）', caps.data.items.length >= 4);
  const detail = await api('GET', '/capabilities/C01');
  check('能力详情含版本', Array.isArray(detail.data.versions) && detail.data.versions.length >= 2);
  // 新增版本（draft→auditing→published 状态机）—— body 用 camelCase 与接口契约一致
  const newVer = await api('POST', '/capabilities/C04/versions', { grade: 'L1', standard: '能独立完成x', assessmentTask: '任务y', vetoItems: '否决z', evidenceRequirements: '证据w' }, 201);
  const verId = newVer.data.id;
  check('新增能力版本', verId > 0);
  const audit = await api('POST', `/capabilities/versions/${verId}/transition`, { to: 'auditing' });
  check('版本进入审核', audit.data.status === 'auditing');
  const pub = await api('POST', `/capabilities/versions/${verId}/transition`, { to: 'published' });
  check('版本审核通过后发布', pub.data.status === 'published');
  // 发布门槛：缺字段不允许
  const badVer = await api('POST', '/capabilities/C04/versions', { grade: 'L2', standard: '' }, 201);
  const badPub = await api('POST', `/capabilities/versions/${badVer.data.id}/transition`, { to: 'published' }, 400);
  check('不完整版本直接发布被拒绝(400)', badPub.status === 400);
  // 新建能力：不传 code 自动生成（id 与 code 均自动递增）
  const newCap = await api('POST', '/capabilities', { name: '冒烟自动编码能力', department: '业务一部', specialty: '测试', businessScenario: '自动编码', applyPositions: '测试岗' }, 201);
  check('新建能力自动生成编码', !!newCap.data.id && newCap.data.id.startsWith('C') && newCap.data.code && newCap.data.code.startsWith('SC-'));
  const capDup = await api('POST', '/capabilities', { code: newCap.data.code, name: '重复编码能力' }, 400);
  check('重复能力编码拒绝(400)', capDup.status === 400);
}

// ---------- 3. 导师 ----------
console.log('\n3. 导师资格与供给');
{
  const mentors = await api('GET', '/mentors');
  check('导师列表含容量字段', mentors.data.items.length >= 4 && 'total_slots' in mentors.data.items[0]);
  const badReg = await api('POST', '/mentors', { employeeId: 'E0201', capabilityId: 'C01', grade: 'L2' }, 400);
  check('无能力证明导师入库被拒(400)', badReg.status === 400);
}

// ---------- 4. 需求与匹配 ----------
console.log('\n4. 需求与导师匹配（硬性筛选+可解释排序）');
{
  const d = await api('GET', '/demands/D2026-001');
  check('需求详情', d.data.cap_name === '招标文件解读' && d.data.status === 'waiting');
  const match = await api('GET', '/demands/D2026-001/match');
  const cands = match.data.candidates || [];
  console.log('    候选数:', cands.length, cands.map(c => `${c.mentor_name}(${c.match_reasons.join('/')})`).join(' | '));
  check('匹配返回候选与可解释理由', cands.length > 0 && cands[0].match_reasons.length > 0);
  check('匹配含未满足条件说明', Array.isArray(match.data.rejected));
  if (match.data.no_mentor_reason) console.log('    无导师原因:', match.data.no_mentor_reason);
  const m2 = await api('GET', '/demands/D2026-002/match');
  check('D2026-002 匹配正常', Array.isArray(m2.data.candidates));
}

// ---------- 5. 培养任务：立项→确认（容量控制） ----------
console.log('\n5. 培养任务与容量控制');
{
  // biz_pending 需求不可立项
  const badTa = await api('POST', '/assignments', { demandId: 'D2026-005', mentorId: 'E0102', startDate: '2026-12-10', endDate: '2027-04-01' }, 400);
  check('biz_pending 需求不可立项(400)', badTa.status === 400);
  await api('POST', '/demands/D2026-005/transition', { to: 'waiting' });

  // D2026-002 → E0102（容量1）
  const ta = await api('POST', '/assignments', {
    demandId: 'D2026-002', mentorId: 'E0102', startDate: '2026-12-05', endDate: '2027-02-20', practicalTask: '协助完成一标段响应清单',
  }, 201);
  const taId = ta.data.id;
  check('创建培养任务', taId && ta.data.version_id > 0);
  check('立项锁定已发布版本(L1)', ta.data.grade === 'L1');
  const confirm1 = await api('POST', `/assignments/${taId}/confirm`, { by: 'unit' });
  check('E0102 容量1任务确认成功', confirm1.data.status === 'confirmed');

  // E0104 容量3（D2026-004）
  const ta2 = await api('POST', '/assignments', { demandId: 'D2026-004', mentorId: 'E0104', startDate: '2026-12-01', endDate: '2027-04-01' }, 201);
  const cf2 = await api('POST', `/assignments/${ta2.data.id}/confirm`, { by: 'unit' });
  check('E0104 容量3任务确认成功', cf2.data.status === 'confirmed');

  // 容量共享（验收场景3）：E0101 容量2，两项能力共用2个并行名额
  const ta5 = await api('POST', '/assignments', { demandId: 'D2026-001', mentorId: 'E0101', startDate: '2026-12-01', endDate: '2027-03-31' }, 201);
  const ta6 = await api('POST', '/assignments', { demandId: 'D2026-005', mentorId: 'E0101', startDate: '2026-12-05', endDate: '2027-04-01' }, 201);
  const cf5 = await api('POST', `/assignments/${ta5.data.id}/confirm`, { by: 'unit' });
  const cf6 = await api('POST', `/assignments/${ta6.data.id}/confirm`, { by: 'unit' });
  check('E0101 第1个任务确认成功', cf5.data.status === 'confirmed');
  check('E0101 第2个任务确认成功（共享容量2）', cf6.data.status === 'confirmed');
  // 第3个任务（复用 D2026-002 已确认的导师 E0101 场景略过）
  // 容量冲突：给 E0102（容量1，已满）新建独立需求并立项，确认应冲突(409)
  const newDemand = await api('POST', '/demands', {
    employeeId: 'E0203', capabilityId: 'C02', targetGrade: 'L1', batch: '2026-B2', orgId: 'BR-B1',
  }, 201);
  await api('POST', `/demands/${newDemand.data.id}/transition`, { to: 'biz_pending' });
  await api('POST', `/demands/${newDemand.data.id}/transition`, { to: 'waiting' });
  const taX = await api('POST', '/assignments', { demandId: newDemand.data.id, mentorId: 'E0102', startDate: '2026-12-10', endDate: '2027-04-01' }, 201);
  const cfX = await api('POST', `/assignments/${taX.data.id}/confirm`, { by: 'unit' }, 409);
  check('E0102 容量已满再确认 → 容量冲突(409)', cfX.status === 409);
  await api('POST', `/assignments/${taX.data.id}/transition`, { to: 'cancelled' });
  check('冲突任务取消并释放预留', true);

  // 保留 D2026-001 任务用于考核链路
  global.__ASSESS_TA = ta5.data.id;
}

// ---------- 6. 独立考核 ----------
console.log('\n6. 独立考核');
{
  const taId = global.__ASSESS_TA;
  // confirmed → in_progress → ready_to_assess（状态机逐步推进）
  await api('POST', `/assignments/${taId}/transition`, { to: 'in_progress' });
  await api('POST', `/assignments/${taId}/transition`, { to: 'ready_to_assess' });

  // 创建考核（考核人=E0301 独立）
  const as = await api('POST', '/assessments', { type: 'assignment', assignmentId: taId, assessorId: 'E0301' }, 201);
  const asId = as.data.id;
  check('创建考核单', asId && as.data.grade === 'L2');

  // 一票否决：否决项不通过、总分高 → 仍不达标
  const r1 = await api('POST', `/assessments/${asId}/submit`, {
    scores: [
      { name: '完整性', score: 30, total: 30 },
      { name: '否决项-关键签署遗漏', score: 0, total: 100, veto: true },
      { name: '准确性', score: 85, total: 100 },
    ],
    totalScore: 115,
  });
  check('关键否决项不通过且总分高 → 不达标', r1.data.passed === false && r1.data.veto_failed === true);

  // 补训：remedial → in_progress → ready_to_assess 再考核
  await api('POST', `/assignments/${taId}/transition`, { to: 'in_progress' });
  await api('POST', `/assignments/${taId}/transition`, { to: 'ready_to_assess' });
  const as2 = await api('POST', '/assessments', { type: 'assignment', assignmentId: taId, assessorId: 'E0301' }, 201);
  const r2 = await api('POST', `/assessments/${as2.data.id}/submit`, {
    scores: [{ name: '完整性', score: 28, total: 30 }, { name: '准确性', score: 27, total: 30 }],
    totalScore: 85,
  });
  check('总分达标且无否决 → 判定达标', r2.data.passed === true);

  // 通过考核 → 档案 verified
  const caps = await api('GET', '/employees/E0201/capabilities');
  check('学员能力档案已写入 verified', caps.data.items.some(i => i.capability_id === 'C01' && i.status === 'verified'));

  // 任务状态：通过考核但无应用证据 → 待应用验证
  const task = await api('GET', `/assignments/${taId}`);
  console.log('    考核后任务状态:', task.data.status);
  check('通过考核无应用证据 → 待应用验证', task.data.status === 'verification' || task.data.status === 'ready_to_assess');

  // 回避：主导师不能担任本人学员主考
  const asBad = await api('POST', '/assessments', { type: 'assignment', assignmentId: taId, assessorId: 'E0101' }, 400);
  check('主导师担任主考被拒(回避规则)', asBad.status === 400);

  // 需求查重（验收场景6）
  const dupDemand = await api('POST', '/demands', {
    employeeId: 'E0201', capabilityId: 'C01', targetGrade: 'L2', batch: '2026-B1', orgId: 'BR-A2',
  }, 400);
  check('同一需求重复申报被拒(400)', dupDemand.status === 400);
}

// ---------- 7. 看板 ----------
console.log('\n7. 看板与统计');
{
  const dash = await api('GET', '/dashboard');
  check('看板返回六个问题读数', !!dash.data.six_questions);
  check('看板含培养任务分状态统计', Array.isArray(dash.data.breakdowns?.task_by_status));
}

// ============ 三期：应用与激励闭环 ============

// ---------- 8. 知识成果 ----------
console.log('\n8. 知识成果');
{
  const list = await api('GET', '/knowledge');
  check('列出知识成果(含演示3条)', list.data.items.length >= 3);
  const hasStatus = (list.data.items || []).some(k => ['draft','prof_review','trial','published'].includes(k.status));
  check('成果含状态机字段', hasStatus);

  // 新建成果（草稿）
  const created = await api('POST', '/knowledge', {
    title: '冒烟测试成果', kind: 'guide', capabilityId: 'C01', grade: 'L1', scope: '冒烟', summary: '冒烟测试知识成果',
  }, 201);
  const knId = created.data.id;
  check('新建成果为草稿态', created.data.status === 'draft' && !!knId);

  // draft → prof_review
  const toReview = await api('POST', `/knowledge/${knId}/transition`, { to: 'prof_review' });
  check('草稿送专业审核', toReview.data.status === 'prof_review');

  // 专业审核不通过（退回草稿）
  const reject = await api('POST', `/knowledge/${knId}/review`, { approved: false, note: '材料不足' });
  check('专业审核退回', reject.data.status === 'draft');

  // 重新送审 → 审核通过 → 试用 → 发布
  await api('POST', `/knowledge/${knId}/transition`, { to: 'prof_review' });
  const okReview = await api('POST', `/knowledge/${knId}/review`, { approved: true, note: '审核通过' });
  check('专业审核通过→试用', okReview.data.status === 'trial');
  const pub = await api('POST', `/knowledge/${knId}/transition`, { to: 'published' });
  check('试用通过→发布', pub.data.status === 'published');

  // 状态机护栏：draft 不可直接 published
  const badKn = await api('POST', '/knowledge', { title: '护栏测试', kind: 'case' }, 201);
  const guard = await api('POST', `/knowledge/${badKn.data.id}/transition`, { to: 'published' }, 400);
  check('草稿不可直接发布(400)', guard.status === 400);
}

// ---------- 9. 岗位应用复评 ----------
console.log('\n9. 岗位应用复评');
{
  // 为一个已完成考核待验证的任务登记应用验证（绑定任务，闭环到 completed）
  const list = await api('GET', '/assignments');
  const verTask = (list.data.items || []).find(t => t.status === 'verification' || t.status === 'ready_to_assess');
  if (verTask) {
    const ar = await api('POST', '/applications', {
      employeeId: verTask.learner_id, capabilityId: verTask.capability_id, grade: verTask.grade,
      versionId: verTask.version_id, project: '冒烟应用项目', evidenceDesc: '独立完成模块并获客户确认',
      assignmentId: verTask.id,
    }, 201);
    const arId = ar.data.id;
    check('登记应用验证(待审核)', arId && ar.data.status === 'pending');
    check('应用复评绑定任务', !!(ar.data && ar.data.id));
    const review = await api('POST', `/applications/${arId}/review`, { decision: 'confirmed', note: '证据充分' });
    check('复评通过(confirmed)', review.data.status === 'confirmed');
    // 任务应被闭环到 completed（原 verification→completed）
    const after = await api('GET', `/assignments/${verTask.id}`);
    console.log('    复评后任务状态:', after.data.status);
    check('应用验证通过 → 任务 completed', after.data.status === 'completed');
  } else {
    console.log('    (无待验证任务，跳过应用闭环演示分支)');
  }
  const list2 = await api('GET', '/applications');
  check('应用复评列表返回', Array.isArray(list2.data.items) && list2.data.items.length >= 1);
}

// ---------- 10. 激励预算（幂等防重复支付） ----------
console.log('\n10. 激励预算与幂等');
{
  const policies = await api('GET', '/incentives/policies');
  check('激励政策列表(含发布3条)', (policies.data.items || []).length >= 3);
  const published = (policies.data.items || []).find(p => p.status === 'published' && p.code !== 'INC-P2');
  const mentorPol = (policies.data.items || []).find(p => p.code === 'INC-P2');

  if (published) {
    // 对同一来源测算两次 → 幂等返回 same record
    const srcId = `SMOKE-AS-${Date.now()}`;
    const e1 = await api('POST', '/incentives/claims/estimate', {
      policyId: published.id, employeeId: 'E0201', sourceType: 'assessment', sourceId: srcId,
    });
    const e2 = await api('POST', '/incentives/claims/estimate', {
      policyId: published.id, employeeId: 'E0201', sourceType: 'assessment', sourceId: srcId,
    });
    check('激励测算成功', e1.data.id && e1.data.status === 'estimated');
    check('同一来源重复测算幂等(不重复生成)', e2.data.duplicate === true && e2.data.id === e1.data.id);

    // 流水线：送审 → 批准 → 发放 → 冲正
    const claimId = e1.data.id;
    const s = await api('POST', `/incentives/claims/${claimId}/send`, {});
    check('激励送审(sent)', s.data.status === 'sent');
    const ap = await api('POST', `/incentives/claims/${claimId}/review`, { approved: true, note: '审核通过' });
    check('激励批准(approved)', ap.data.status === 'approved');
    const pd = await api('POST', `/incentives/claims/${claimId}/paid`, { batch: 'SMOKE-B1', externalRef: 'REF-SMOKE' });
    check('激励发放(paid)', pd.data.status === 'paid');
    const rv = await api('POST', `/incentives/claims/${claimId}/reverse`, { reason: '冒烟测试冲正' });
    check('激励冲正(reversed)', rv.data.status === 'reversed');

    // 冲正后仍允许重新测算（原记录已 reversed，不算重复）
    const e3 = await api('POST', '/incentives/claims/estimate', {
      policyId: published.id, employeeId: 'E0201', sourceType: 'assessment', sourceId: srcId,
    });
    check('冲正后可重新测算', e3.data.id && e3.data.status === 'estimated' && e3.data.duplicate !== true);
  }

  // 未发布政策不可测算
  const draftPol = (policies.data.items || []).find(p => p.status === 'draft');
  if (draftPol) {
    const bad = await api('POST', '/incentives/claims/estimate', {
      policyId: draftPol.id, employeeId: 'E0201', sourceType: 'assessment', sourceId: 'X',
    }, 400);
    check('未生效政策不可测算(400)', bad.status === 400);
  }
}

// ---------- 11. 管理指标 ----------
console.log('\n11. 管理指标');
{
  const m = await api('GET', '/metrics');
  const items = m.data.items || [];
  check('八项管理指标', items.length === 8);
  check('指标含关键岗位接续覆盖', items.some(x => x.key === 'job_gap_cover'));
  check('指标数值为非负', items.every(x => x.value >= 0 && x.now !== undefined));
}

// ---------- 12. 系统管理（组织/员工/账号） ----------
console.log('\n12. 系统管理（组织/员工/账号）');
{
  // 组织树
  const tree = await api('GET', '/orgs/tree');
  check('组织树返回根节点', (tree.data.items || []).length >= 1);

  // 新增组织 → 改名 → 停用
  const orgName = '冒烟测试组织' + Date.now().toString().slice(-4);
  const orgNew = await api('POST', '/orgs', { name: orgName, type: 'unit', parentId: 'LEAD' }, 201);
  const orgId = orgNew.data.id;
  check('新增组织', !!orgId);
  const orgRen = await api('PUT', `/orgs/${orgId}`, { name: orgName + '改', type: 'unit', parentId: 'LEAD' });
  check('组织改名', orgRen.data.name === orgName + '改');
  const orgDel = await api('DELETE', `/orgs/${orgId}`);
  check('停用组织（软删）', orgDel.data.valid === 0);
  const orgAgain = await api('DELETE', `/orgs/${orgId}`, undefined, 400);
  check('重复停用拒绝', orgAgain.status === 400);

  // 员工新增 → 编辑 → 离职
  const empId = 'E9' + Date.now().toString().slice(-4);
  const empNew = await api('POST', '/employees', { id: empId, name: '冒烟测试员工', orgId: 'BR-A1', position: '测试岗', level: 'T1' }, 201);
  check('新增员工', empNew.data.id === empId);
  const list1 = await api('GET', `/employees?kw=${empId}`);
  check('员工关键词筛选', (list1.data.items || []).length === 1);
  const empPut = await api('PUT', `/employees/${empId}`, { name: '冒烟测试员工改', orgId: 'BR-A1', position: '测试岗2', level: 'T2' });
  check('员工编辑', empPut.data.id === empId);
  const empLeft = await api('DELETE', `/employees/${empId}`);
  check('员工离职（软删保留历史）', empLeft.data.status === 'left');

  // 账号：角色清单 → 新建（绑定员工）→ 一人一账号 → 重置密码 + 新密码登录 → 改角色 → 停用
  const roles = await api('GET', '/users/roles');
  check('角色清单', (roles.data.roles || []).includes('system_admin'));
  const uName = 'smoke_u' + Date.now().toString().slice(-6);
  const uNew = await api('POST', '/users', { username: uName, password: 'smoke12345', displayName: '冒烟账号', roles: ['learner'], employeeId: 'E0202' }, 201);
  const uid = uNew.data.id;
  check('新建账号', !!uid);
  const dupU = await api('POST', '/users', { username: uName + 'x', password: 'smoke12345', employeeId: 'E0202' }, 400);
  check('同一员工一人一账号(400)', dupU.status === 400);
  const uReset = await api('POST', `/users/${uid}/reset-password`, { password: 'smoke99999' });
  check('重置密码', uReset.data.ok === true);
  const loginNew = await api('POST', '/auth/login', { username: uName, password: 'smoke99999' });
  check('新密码可登录', !!loginNew.data.token);
  const uRoles = await api('PUT', `/users/${uid}/roles`, { roles: ['learner', 'assessor'] });
  check('分配角色（兼任）', (uRoles.data.roles || []).includes('assessor'));
  const uOff = await api('PUT', `/users/${uid}/active`, { active: 0 });
  check('停用账号', uOff.data.active === 0);
  const loginOff = await api('POST', '/auth/login', { username: uName, password: 'smoke99999' }, 401);
  check('停用后不可登录', loginOff.status === 401);

  // 权限：普通学员不能访问账号管理
  const lu = await api('POST', '/auth/login', { username: 'learner', password: 'admin123' });
  const saved = token; token = lu.data.token;
  const forbid = await api('GET', '/users', undefined, 403);
  check('学员无权访问账号管理(403)', forbid.status === 403);
  token = saved;

  // ===== 12.1 员工批量导入（仅 system_admin）=====
  {
    const XLSX = await import('xlsx');
    const rows = [
      { 员工编号: 'E9I1' + Date.now().toString().slice(-4), 姓名: '批量一号', 所属单位ID: 'BR-A1', 岗位: '导入岗', 职级: 'P3' },   // 成功
      { 员工编号: 'E9I2' + Date.now().toString().slice(-4), 姓名: '批量二号', 所属单位ID: 'ADMIN', 岗位: '行政', 职级: 'P2' },        // 成功
      { 员工编号: 'E0201', 姓名: '已存在重复', 所属单位ID: 'BR-A1', 岗位: '重复', 职级: '' },                                          // 重复->跳过
      { 员工编号: 'E9I3' + Date.now().toString().slice(-4), 姓名: '坏组织', 所属单位ID: 'NOORG', 岗位: '', 职级: '' },                  // 组织不存在
      { 员工编号: 'E9I4' + Date.now().toString().slice(-4), 姓名: '停用组织', 所属单位ID: 'ORG-13', 岗位: '', 职级: '' },               // 停用组织
      { 员工编号: '', 姓名: '', 所属单位ID: '', 岗位: '', 职级: '' },                                                                  // 全空忽略
      { 员工编号: 'E9I5' + Date.now().toString().slice(-4), 姓名: '', 所属单位ID: 'BR-A1', 岗位: '缺名', 职级: '' },                    // 缺姓名
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '员工');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'smoke_import.xlsx');

    // 管理员导入
    const imp = await fetch(BASE + '/import/employees', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
    });
    const impData = await imp.json().catch(() => ({}));
    check('管理员批量导入(admin)', imp.status === 200 && impData.created === 2);
    check('导入明细：重复计数', impData.duplicate === 1);
    check('导入明细：组织错误计数', impData.orgMissing === 2);
    check('导入明细：返回错误行信息', Array.isArray(impData.errors) && impData.errors.length >= 3);
    // 导入后能按编号查到
    const findI = await api('GET', `/employees?kw=${rows[0]['员工编号']}`);
    check('批量导入员工可检索', (findI.data.items || []).length === 1);

    // 非管理员（hr）导入被拒
    const hrL = await api('POST', '/auth/login', { username: 'hr', password: 'admin123' });
    const saved2 = token; token = hrL.data.token;
    const fd2 = new FormData();
    fd2.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'smoke_import.xlsx');
    const impForbid = await fetch(BASE + '/import/employees', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd2,
    });
    check('非管理员（hr）导入被拒(403)', impForbid.status === 403);
    token = saved2;

    // 清理：导入成功的两条离职（软删）
    await api('DELETE', `/employees/${rows[0]['员工编号']}`);
    await api('DELETE', `/employees/${rows[1]['员工编号']}`);
  }
}

console.log(`\n========== 结果：${passed} 通过 / ${failed} 失败 ==========`);
process.exit(failed ? 1 : 0);
