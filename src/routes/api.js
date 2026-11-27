/**
 * 各业务路由
 * 对接设计方案 9.2 接口设计要点：POST /capabilities/{id}/versions、
 * /assignments/{id}/confirm（事务内复查并锁定容量）、/assessments/{id}/submit。
 */
import { Router } from 'express';
import multer from 'multer';
import * as authSvc from '../services/auth.js';
import * as capSvc from '../services/capabilities.js';
import * as demandSvc from '../services/demands.js';
import * as assignSvc from '../services/assignments.js';
import * as assessSvc from '../services/assessments.js';
import * as matchingSvc from '../services/matching.js';
import * as dashboardSvc from '../services/dashboard.js';
import * as excelSvc from '../services/excel.js';
import * as phase3Svc from '../services/phase3.js';
import * as adminSvc from '../services/admin.js';
import * as approvalSvc from '../services/approvals.js';
import { db } from '../db/database.js';

export const { requireAuth, requireRoles } = authSvc;

export function apiRouter() {
  const router = Router();
  // 公开：登录/登出/当前用户
  router.use('/auth', authRoutes());
  // 其余全部需要登录
  router.use(requireAuth);
  router.use('/capabilities', capabilityRoutes());
  router.use('/mentors', mentorRoutes());
  router.use('/demands', demandRoutes());
  router.use('/assignments', assignmentRoutes());
  router.use('/assessments', assessmentRoutes());
  router.use('/dashboard', dashboardRoutes());
  router.use('/employees', employeeRoutes());
  router.use('/orgs', orgRoutes());
  router.use('/users', userRoutes());
  router.use('/evidence', evidenceRoutes());
  router.use('/import', importRoutes());
  router.use('/knowledge', knowledgeRoutes());
  router.use('/applications', applicationRoutes());
  router.use('/incentives', incentiveRoutes());
  router.use('/metrics', metricRoutes());
  router.use('/approvals', approvalRoutes());
  return router;
}

function authRoutes() {
  const r = Router();
  r.post('/login', (req, res) => {
    try {
      const { username, password } = req.body || {};
      const result = authSvc.login(username, password);
      res.json(result);
    } catch (e) {
      res.status(401).json({ error: e.message });
    }
  });
  r.post('/logout', requireAuth, (req, res) => {
    authSvc.logout(req.token);
    res.json({ ok: true });
  });
  r.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });
  return r;
}

function capabilityRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    res.json({ items: capSvc.listCapabilities() });
  });
  r.get('/:id', (req, res) => {
    const c = capSvc.getCapability(req.params.id);
    if (!c) return res.status(404).json({ error: '能力不存在' });
    res.json({ ...c, versions: capSvc.getCapabilityVersions(req.params.id) });
  });
  r.post('/', requireRoles('system_admin', 'business', 'coordinator'), (req, res) => {
    try {
      const out = capSvc.createCapability({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 9.2 示例: POST /capabilities/{id}/versions
  r.post('/:id/versions', requireRoles('system_admin', 'business', 'coordinator'), (req, res) => {
    try {
      const c = capSvc.getCapability(req.params.id);
      if (!c) return res.status(404).json({ error: '能力不存在' });
      const out = createVersionFor(req.params.id, req.body, req.user.employee_id);
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/versions/:versionId/transition', requireRoles('system_admin', 'business', 'coordinator'), (req, res) => {
    try {
      const out = capSvc.transitionCapabilityVersion(Number(req.params.versionId), req.body.to, req.user.employee_id, req.body.reason);
      res.json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

/** 新增能力版本（继承基础字段，新行；已发布版本只读） */
function createVersionFor(capabilityId, body, operatorId) {
  const v = body;
  const res = db.prepare(`
    INSERT INTO capability_version
      (capability_id, version_no, grade, grade_name, standard, prereq, job_permit, assessment_task,
       score_dimensions, veto_items, evidence_requirements, valid_years, status, owner)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?)
  `).run(capabilityId, v.versionNo || 'V1.0', v.grade, v.gradeName || '', v.standard || '', v.prereq || '',
         v.jobPermit || '', v.assessmentTask || '', v.scoreDimensions || '', v.vetoItems || '',
         v.evidenceRequirements || '', v.validYears || 2, v.owner || '');
  authSvc.logEvent('capability_version', String(res.lastInsertRowid), 'newVersion', operatorId, null, 'draft', '');
  return { id: Number(res.lastInsertRowid), status: 'draft', capability_id: capabilityId };
}

function mentorRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    res.json({ items: capSvc.listMentors(req.query) });
  });
  r.post('/', requireRoles('system_admin', 'coordinator', 'business', 'unit_admin', 'mentor'), (req, res) => {
    try {
      const out = capSvc.registerMentor({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/review', requireRoles('system_admin', 'coordinator', 'business'), (req, res) => {
    try {
      res.json(capSvc.reviewMentorQualification(Number(req.params.id), { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function demandRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    const q = req.query;
    res.json({ items: demandSvc.listDemands({
      status: q.status, orgId: q.orgId, employeeId: q.employeeId, capabilityId: q.capabilityId,
    }) });
  });
  r.get('/:id', (req, res) => {
    const d = demandSvc.getDemand(req.params.id);
    if (!d) return res.status(404).json({ error: '需求不存在' });
    res.json(d);
  });
  r.post('/', requireRoles('system_admin', 'unit_admin', 'coordinator', 'branch_head'), (req, res) => {
    try {
      const out = demandSvc.createDemand({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/transition', requireRoles('system_admin', 'unit_admin', 'coordinator', 'business', 'branch_head'), (req, res) => {
    try {
      res.json(demandSvc.transitionDemand(req.params.id, req.body.to, req.user.employee_id, req.body.reason));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 导师匹配（4.1）
  r.get('/:id/match', (req, res) => {
    try {
      res.json(matchingSvc.matchCandidates(req.params.id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function assignmentRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    const q = req.query;
    res.json({ items: assignSvc.listAssignments({
      mentorId: q.mentorId, learnerId: q.learnerId, status: q.status, capabilityId: q.capabilityId,
    }) });
  });
  r.get('/:id', (req, res) => {
    const a = assignSvc.getAssignment(req.params.id);
    if (!a) return res.status(404).json({ error: '任务不存在' });
    res.json(a);
  });
  r.post('/', requireRoles('system_admin', 'coordinator', 'business', 'unit_admin'), (req, res) => {
    try {
      const out = assignSvc.createAssignment({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 9.2 示例: POST /assignments/{id}/confirm —— 事务内复查容量，并发只成功一
  r.post('/:id/confirm', requireRoles('system_admin', 'coordinator', 'business', 'unit_admin', 'branch_head'), (req, res) => {
    try {
      res.json(matchingSvc.confirmAssignment(req.params.id, req.user.employee_id, req.body.by || 'unit'));
    } catch (e) { res.status(409).json({ error: e.message, code: 'CAPACITY_CONFLICT' }); }
  });
  r.post('/:id/transition', requireRoles('system_admin', 'coordinator', 'mentor', 'unit_admin'), (req, res) => {
    try {
      res.json(assignSvc.transitionAssignment(req.params.id, req.body.to, req.user.employee_id, req.body.reason));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function assessmentRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    const q = req.query;
    res.json({ items: assessSvc.listAssessments({
      employeeId: q.employeeId, assessorId: q.assessorId, status: q.status,
    }) });
  });
  r.post('/', requireRoles('system_admin', 'assessor', 'coordinator'), (req, res) => {
    try {
      const out = assessSvc.createAssessment({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 9.2 示例: POST /assessments/{id}/submit
  r.post('/:id/submit', requireRoles('system_admin', 'assessor'), (req, res) => {
    try {
      res.json(assessSvc.submitAssessment(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/review', requireRoles('system_admin', 'coordinator', 'business'), (req, res) => {
    try {
      res.json(assessSvc.reviewAssessment(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function dashboardRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    res.json(dashboardSvc.dashboardStats({ orgId: req.query.orgId }));
  });
  r.get('/events', (req, res) => {
    res.json({ items: dashboardSvc.workflowEvents({ objectType: req.query.objectType, objectId: req.query.objectId, limit: Number(req.query.limit || 50) }) });
  });
  r.get('/evidence', (req, res) => {
    // 服务端逐对象鉴权：跨单位不可访问（简化：二期按对象类型+组织过滤，此处返回列表）
    const { objectType, objectId } = req.query;
    res.json({ items: listEvidence(objectType, objectId) });
  });
  return r;
}

/** 通用业务审批流路由 */
function approvalRoutes() {
  const r = Router();
  // 我的待办（审批人视角）
  r.get('/todos', (req, res) => {
    res.json({ items: approvalSvc.myTodos(req.user.employee_id) });
  });
  // 我发起的
  r.get('/mine', (req, res) => {
    res.json({ items: approvalSvc.listFlows({ creatorId: req.user.employee_id }) });
  });
  // 按单据查流（审批链路展示）
  r.get('/', (req, res) => {
    const { objectType, objectId, status } = req.query;
    if (objectType && objectId) {
      return res.json({ items: approvalSvc.findFlowsByObject(objectType, objectId) });
    }
    res.json({ items: approvalSvc.listFlows({ status, creatorId: req.query.creatorId }) });
  });
  // 流程详情
  r.get('/:id', (req, res) => {
    const f = approvalSvc.getApprovalFlow(Number(req.params.id));
    if (!f) return res.status(404).json({ error: '审批流不存在' });
    res.json(f);
  });
  // 发起审批流（立项/提交角色）
  r.post('/', requireRoles('system_admin', 'coordinator', 'business', 'unit_admin', 'branch_head', 'mentor', 'assessor'), (req, res) => {
    try {
      const out = approvalSvc.createApproval({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 审批：通过/驳回（审批人本人）
  r.post('/nodes/:nodeId/decide', (req, res) => {
    try {
      const out = approvalSvc.decideApproval(Number(req.params.nodeId), {
        decision: req.body.decision, operatorId: req.user.employee_id, comment: req.body.comment || '',
      });
      res.json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 撤回（发起人）
  r.post('/:id/withdraw', (req, res) => {
    try {
      res.json(approvalSvc.withdrawApproval(Number(req.params.id), req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function employeeRoutes() {
  const r = Router();
  // 员工列表（支持 orgId/kw 筛选）
  r.get('/', (req, res) => {
    const { orgId, kw } = req.query;
    const items = (orgId || kw) ? adminSvc.listEmployees({ orgId, kw }) : demandSvc.listEmployees();
    res.json({ items });
  });
  // 员工管理：新增（system_admin/hr/coordinator/unit_admin）
  r.post('/', requireRoles('system_admin', 'hr', 'coordinator', 'unit_admin'), (req, res) => {
    try {
      const rst = adminSvc.createEmployee({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(rst);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 员工管理：编辑 / 离职（软删保留历史）
  r.put('/:id', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.updateEmployee(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.delete('/:id', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.leaveEmployee(req.params.id, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.get('/orgs/all', (req, res) => {
    res.json({ items: demandSvc.listOrganizations() });
  });
  r.get('/:id/capabilities', (req, res) => {
    res.json({ items: capSvc.employeeCapabilities(req.params.id) });
  });
  return r;
}

function orgRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    res.json({ items: adminSvc.orgList() });
  });
  r.get('/tree', (req, res) => {
    res.json({ items: adminSvc.orgTree() });
  });
  r.post('/', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.status(201).json(adminSvc.createOrg({ ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.put('/:id', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.updateOrg(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.delete('/:id', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.disableOrg(req.params.id, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

function userRoutes() {
  const r = Router();
  r.get('/', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    res.json({ items: adminSvc.listUsers() });
  });
  r.post('/', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.status(201).json(adminSvc.createUser({ ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/reset-password', requireRoles('system_admin', 'hr'), (req, res) => {
    try {
      res.json(adminSvc.resetPassword(Number(req.params.id), req.body.password, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.put('/:id/roles', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.updateUserRoles(Number(req.params.id), req.body.roles, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.put('/:id/active', requireRoles('system_admin', 'hr', 'coordinator'), (req, res) => {
    try {
      res.json(adminSvc.setUserActive(Number(req.params.id), req.body.active, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.get('/roles', (req, res) => {
    res.json({ roles: adminSvc.ROLES, zh: adminSvc.ROLES_ZH });
  });
  return r;
}

function evidenceRoutes() {
  const r = Router();
  const upload = multer({ dest: 'data/evidence/' });
  r.post('/', requireRoles('system_admin', 'mentor', 'assessor', 'unit_admin', 'coordinator', 'branch_head', 'learner'),
    upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '缺少文件' });
      const { createHash } = await import('node:crypto');
      const fs = await import('node:fs');
      const buf = fs.readFileSync(req.file.path);
      const checksum = createHash('sha256').update(buf).digest('hex');
      authSvc.addEvidence({
        objectType: req.body.objectType, objectId: req.body.objectId,
        fileName: req.file.originalname, filePath: req.file.path, fileSize: req.file.size,
        mime: req.file.mimetype, checksum,
      }, req.user.employee_id);
      res.status(201).json({ ok: true, name: req.file.originalname });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.get('/', (req, res) => {
    const { objectType, objectId } = req.query;
    res.json({ items: listEvidence(objectType, objectId) });
  });
  return r;
}

function importRoutes() {
  const r = Router();
  const sendXlsx = (buf, filename) => (req, res) => {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.send(buf);
  };
  r.get('/template/employees', sendXlsx(excelSvc.exportEmployeeTemplate(), 'employees_template.xlsx'));
  r.get('/export/capabilities', sendXlsx(excelSvc.exportCapabilities(), 'capabilities.xlsx'));
  r.get('/export/demands', sendXlsx(excelSvc.exportDemands(), 'demands.xlsx'));
  r.get('/export/capability-records', sendXlsx(excelSvc.exportCapabilityRecords(), 'capability_records.xlsx'));

  const mul = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
  // 员工批量导入：仅 system_admin（管理员）可用
  r.post('/employees', requireRoles('system_admin'), mul.single('file'), (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '缺少文件' });
      const rows = excelSvc.parseXlsxBuffer(req.file.buffer);
      res.json(excelSvc.importEmployees(rows, { operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/capabilities', requireRoles('system_admin', 'business', 'coordinator'), mul.single('file'), (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '缺少文件' });
      const rows = excelSvc.parseXlsxBuffer(req.file.buffer);
      res.json(excelSvc.importCapabilities(rows));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

export function listEvidence(objectType, objectId) {
  return db.prepare(`SELECT * FROM evidence WHERE object_type=? AND object_id=? ORDER BY id DESC`)
    .all(objectType, objectId);
}

// ============ 三期：知识成果 ============
function knowledgeRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    const q = req.query;
    res.json({ items: phase3Svc.listKnowledge({ status: q.status, capabilityId: q.capabilityId, authorId: q.authorId, keyword: q.keyword }) });
  });
  r.post('/', requireRoles('system_admin', 'mentor', 'coordinator'), (req, res) => {
    try {
      const out = phase3Svc.createKnowledge({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/transition', requireRoles('system_admin', 'coordinator'), (req, res) => {
    try {
      res.json(phase3Svc.transitionKnowledge(req.params.id, req.body.to, req.user.employee_id, req.body.reason));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/:id/review', requireRoles('system_admin', 'coordinator', 'business'), (req, res) => {
    try {
      res.json(phase3Svc.reviewKnowledge(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

// ============ 三期：岗位应用复评 ============
function applicationRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    const q = req.query;
    res.json({ items: phase3Svc.listApplications({ status: q.status, employeeId: q.employeeId, capabilityId: q.capabilityId }) });
  });
  // 登记应用验证（提交复评）
  r.post('/', requireRoles('system_admin', 'mentor', 'unit_admin', 'branch_head', 'learner', 'coordinator'), (req, res) => {
    try {
      const out = phase3Svc.recordApplication({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 审核复评：confirmed / extension / reassess
  r.post('/:id/review', requireRoles('system_admin', 'coordinator', 'business'), (req, res) => {
    try {
      res.json(phase3Svc.reviewApplication(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

// ============ 三期：激励政策与发放 ============
function incentiveRoutes() {
  const r = Router();
  // 政策
  r.get('/policies', (req, res) => {
    res.json({ items: phase3Svc.listPolicies({ status: req.query.status }) });
  });
  r.post('/policies', requireRoles('system_admin', 'coordinator', 'hr', 'finance'), (req, res) => {
    try {
      const out = phase3Svc.createPolicy({ ...req.body, operatorId: req.user.employee_id });
      res.status(201).json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/policies/:id/transition', requireRoles('system_admin', 'coordinator', 'hr'), (req, res) => {
    try {
      res.json(phase3Svc.transitionPolicy(Number(req.params.id), req.body.to, req.user.employee_id, req.body.reason));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  // 激励单
  r.get('/claims', (req, res) => {
    const q = req.query;
    res.json({ items: phase3Svc.listClaims({ status: q.status, employeeId: q.employeeId, sourceType: q.sourceType }) });
  });
  // 测算（幂等，防重复支付）
  r.post('/claims/estimate', requireRoles('system_admin', 'coordinator', 'unit_admin'), (req, res) => {
    try {
      res.json(phase3Svc.estimateClaim({ ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/claims/:id/send', requireRoles('system_admin', 'coordinator', 'unit_admin'), (req, res) => {
    try {
      res.json(phase3Svc.sendClaim(req.params.id, req.user.employee_id));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/claims/:id/review', requireRoles('system_admin', 'coordinator', 'finance', 'hr'), (req, res) => {
    try {
      res.json(phase3Svc.reviewClaim(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/claims/:id/paid', requireRoles('system_admin', 'finance'), (req, res) => {
    try {
      res.json(phase3Svc.markPaid(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  r.post('/claims/:id/reverse', requireRoles('system_admin', 'finance', 'coordinator'), (req, res) => {
    try {
      res.json(phase3Svc.reverseClaim(req.params.id, { ...req.body, operatorId: req.user.employee_id }));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  return r;
}

// ============ 三期：管理指标 ============
function metricRoutes() {
  const r = Router();
  r.get('/', (req, res) => {
    res.json({ items: phase3Svc.managementMetrics() });
  });
  return r;
}
