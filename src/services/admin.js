/**
 * 系统管理服务：组织管理、员工管理、账号管理（后台管理模块）
 * 全部写操作均可审计（logEvent），组织/员工/账号变更保留历史（软删/停用而非物理删除）。
 */
import { db } from '../db/database.js';
import { hashPassword } from '../db/schema.js';
import { logEvent } from './auth.js';

const ORG_TYPES = ['leading', 'coord', 'department', 'branch', 'support', 'unit', 'team'];
const ROLES = ['system_admin', 'coordinator', 'business', 'branch_head', 'unit_admin', 'mentor', 'assessor', 'learner', 'hr', 'finance'];
const ROLES_ZH = {
  system_admin: '系统管理员', coordinator: '统筹办', business: '业务部门',
  branch_head: '分公司负责人', unit_admin: '单位管理员', mentor: '导师',
  assessor: '独立考核人', learner: '学员', hr: '人力资源', finance: '财务',
};

/** 组织树（带层级深度与子节点） */
export function orgTree() {
  const all = db.prepare('SELECT * FROM organization ORDER BY type, id').all();
  const byId = Object.fromEntries(all.map(o => [o.id, { ...o, children: [] }]));
  const roots = [];
  all.forEach(o => {
    const node = byId[o.id];
    if (o.parent_id && byId[o.parent_id]) byId[o.parent_id].children.push(node);
    else roots.push(node);
  });
  return roots;
}

/** 组织列表（扁平，含直属员工数） */
export function orgList() {
  return db.prepare(`
    SELECT o.*, (SELECT COUNT(*) FROM employee e WHERE e.org_id=o.id AND e.status='active') AS emp_count
    FROM organization o ORDER BY o.type, o.id
  `).all();
}

/** 新增组织（生成编号 ORG-序号） */
export function createOrg({ name, parentId, type = 'unit', operatorId }) {
  if (!name || !name.trim()) throw new Error('组织名称不能为空');
  if (!ORG_TYPES.includes(type)) throw new Error(`组织类型必须为：${ORG_TYPES.join('/')}`);
  const seq = db.prepare('SELECT COUNT(*) c FROM organization').get().c + 1;
  const id = `ORG-${String(seq).padStart(2, '0')}`;
  if (parentId) {
    const p = db.prepare('SELECT * FROM organization WHERE id=?').get(parentId);
    if (!p) throw new Error('上级组织不存在');
  }
  db.prepare('INSERT INTO organization (id,name,parent_id,type,valid) VALUES (?,?,?,?,1)')
    .run(id, name.trim(), parentId || null, type);
  logEvent('organization', id, 'create', operatorId, null, 'active', `创建组织 ${name}`);
  return { id, name: name.trim(), parent_id: parentId || null, type, valid: 1 };
}

/** 更新组织（改名/调整上级） */
export function updateOrg(id, { name, parentId, type, operatorId }) {
  const org = db.prepare('SELECT * FROM organization WHERE id=?').get(id);
  if (!org) throw new Error('组织不存在');
  if (name !== undefined && (!name.trim())) throw new Error('组织名称不能为空');
  if (parentId) {
    if (parentId === id) throw new Error('上级组织不能是自己');
    const p = db.prepare('SELECT * FROM organization WHERE id=?').get(parentId);
    if (!p) throw new Error('上级组织不存在');
  }
  db.prepare('UPDATE organization SET name=?, parent_id=?, type=? WHERE id=?')
    .run(name !== undefined ? name.trim() : org.name,
      parentId !== undefined ? parentId : org.parent_id,
      type !== undefined ? type : org.type, id);
  logEvent('organization', id, 'update', operatorId, org.valid, org.valid, '更新组织信息');
  return { id, name: db.prepare('SELECT name FROM organization WHERE id=?').get(id).name };
}

/** 停用组织（软删：有子组织或在职员工则拒绝） */
export function disableOrg(id, operatorId) {
  const org = db.prepare('SELECT * FROM organization WHERE id=?').get(id);
  if (!org) throw new Error('组织不存在');
  if (org.valid === 0) throw new Error('该组织已停用');
  const child = db.prepare('SELECT COUNT(*) c FROM organization WHERE parent_id=? AND valid=1').get(id).c;
  if (child > 0) throw new Error('存在下级组织，不能停用');
  const emps = db.prepare('SELECT COUNT(*) c FROM employee WHERE org_id=? AND status=\'active\'').get(id).c;
  if (emps > 0) throw new Error('存在在职员工，不能停用（先调整员工归属）');
  db.prepare('UPDATE organization SET valid=0 WHERE id=?').run(id);
  logEvent('organization', id, 'disable', operatorId, 'active', 'disabled', '停用组织');
  return { id, valid: 0 };
}

/** 员工列表（含组织名，可按组织/关键词过滤） */
export function listEmployees({ orgId, kw }) {
  let sql = `SELECT e.*, org.name AS org_name FROM employee e JOIN organization org ON org.id=e.org_id WHERE 1=1`;
  const conds = [];
  const args = [];
  if (orgId) { conds.push('e.org_id=?'); args.push(orgId); }
  if (kw) { conds.push('(e.id LIKE ? OR e.name LIKE ? OR e.position LIKE ?)'); args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
  if (conds.length) sql += ' AND ' + conds.join(' AND ');
  sql += ' ORDER BY e.id';
  return db.prepare(sql).all(...args);
}

/** 新增员工 */
export function createEmployee({ id, name, orgId, position, level, operatorId }) {
  if (!id || !id.trim()) throw new Error('员工编号不能为空');
  if (!name || !name.trim()) throw new Error('员工姓名不能为空');
  if (!orgId) throw new Error('必须选择所属组织');
  const exist = db.prepare('SELECT id FROM employee WHERE id=?').get(id.trim());
  if (exist) throw new Error(`员工编号 ${id} 已存在`);
  const org = db.prepare('SELECT valid FROM organization WHERE id=?').get(orgId);
  if (!org || org.valid !== 1) throw new Error('所属组织不存在或已停用');
  db.prepare("INSERT INTO employee (id,name,org_id,position,status,level) VALUES (?,?,?,?, 'active',?)")
    .run(id.trim(), name.trim(), orgId, position || '', level || '');
  logEvent('employee', id.trim(), 'create', operatorId, null, 'active', `入职 ${name}`);
  return { id: id.trim(), name: name.trim() };
}

/** 更新员工（组织/岗位/职级） */
export function updateEmployee(id, { name, orgId, position, level, operatorId }) {
  const e = db.prepare('SELECT * FROM employee WHERE id=?').get(id);
  if (!e) throw new Error('员工不存在');
  if (name !== undefined && !name.trim()) throw new Error('员工姓名不能为空');
  if (orgId) {
    const org = db.prepare('SELECT valid FROM organization WHERE id=?').get(orgId);
    if (!org || org.valid !== 1) throw new Error('所属组织不存在或已停用');
  }
  db.prepare('UPDATE employee SET name=?, org_id=?, position=?, level=? WHERE id=?')
    .run(name !== undefined ? name.trim() : e.name,
      orgId || e.org_id,
      position !== undefined ? position : e.position,
      level !== undefined ? level : e.level, id);
  logEvent('employee', id, 'update', operatorId, e.status, e.status, '更新员工信息');
  return { id };
}

/** 办理离职（软删：保留档案历史，停账号可选） */
export function leaveEmployee(id, operatorId) {
  const e = db.prepare('SELECT * FROM employee WHERE id=?').get(id);
  if (!e) throw new Error('员工不存在');
  if (e.status === 'left') throw new Error('该员工已离职');
  db.prepare("UPDATE employee SET status='left' WHERE id=?").run(id);
  // 连带停用绑定账号（保留记录）
  db.prepare("UPDATE users SET active=0 WHERE employee_id=? AND active=1").run(id);
  logEvent('employee', id, 'leave', operatorId, 'active', 'left', '办理离职');
  return { id, status: 'left' };
}

/** 账号列表（含绑定员工/组织） */
export function listUsers() {
  return db.prepare(`
    SELECT u.id, u.username, u.display_name, u.roles, u.employee_id, u.org_id, u.active, u.created_at,
           e.name AS emp_name, o.name AS org_name
    FROM users u LEFT JOIN employee e ON e.id=u.employee_id LEFT JOIN organization o ON o.id=u.org_id
    ORDER BY u.id
  `).all();
}

/** 新建账号（绑定已有员工，一人一账号） */
export function createUser({ username, password, displayName, roles, employeeId, orgId, operatorId }) {
  const u = username ? username.trim() : '';
  if (!u) throw new Error('用户名不能为空');
  if (!password || password.length < 6) throw new Error('密码至少 6 位');
  if (db.prepare('SELECT id FROM users WHERE username=?').get(u)) throw new Error(`用户名 ${u} 已存在`);
  if (employeeId) {
    if (db.prepare('SELECT id FROM users WHERE employee_id=?').get(employeeId)) throw new Error('该员工已绑定账号（一人一账号）');
    const e = db.prepare('SELECT name, org_id FROM employee WHERE id=? AND status=\'active\'').get(employeeId);
    if (!e) throw new Error('绑定的员工不存在或已离职');
    if (!orgId) orgId = e.org_id;
  }
  const rolesArr = (roles || []).filter(r => ROLES.includes(r));
  if (!rolesArr.length && !employeeId) throw new Error('请至少分配一个角色');
  const res = db.prepare(
    'INSERT INTO users (username,password_hash,display_name,roles,employee_id,org_id,active) VALUES (?,?,?,?,?,?,1)'
  ).run(u, hashPassword(password), displayName || u, JSON.stringify(rolesArr), employeeId || null, orgId || null);
  logEvent('users', `u${res.lastInsertRowid}`, 'create', operatorId, null, 'active', `新建账号 ${u}`);
  return { id: Number(res.lastInsertRowid), username: u };
}

/** 重置密码 */
export function resetPassword(id, newPassword, operatorId) {
  if (!newPassword || newPassword.length < 6) throw new Error('密码至少 6 位');
  const u = db.prepare('SELECT username FROM users WHERE id=?').get(id);
  if (!u) throw new Error('账号不存在');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(newPassword), id);
  logEvent('users', `u${id}`, 'reset_pwd', operatorId, null, null, `重置密码 ${u.username}`);
  return { ok: true };
}

/** 分配角色 */
export function updateUserRoles(id, roles, operatorId) {
  const u = db.prepare('SELECT username, roles FROM users WHERE id=?').get(id);
  if (!u) throw new Error('账号不存在');
  const rolesArr = (roles || []).filter(r => ROLES.includes(r));
  if (!rolesArr.length) throw new Error('至少保留一个角色');
  db.prepare('UPDATE users SET roles=? WHERE id=?').run(JSON.stringify(rolesArr), id);
  logEvent('users', `u${id}`, 'roles', operatorId, u.roles, JSON.stringify(rolesArr), `调整角色 ${u.username}`);
  return { id, username: u.username, roles: rolesArr };
}

/** 启停账号 */
export function setUserActive(id, active, operatorId) {
  const u = db.prepare('SELECT username, active FROM users WHERE id=?').get(id);
  if (!u) throw new Error('账号不存在');
  if (u.username === 'admin' && active !== 1) throw new Error('内置 admin 账号不可停用');
  db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, id);
  logEvent('users', `u${id}`, active ? 'enable' : 'disable', operatorId, u.active, active ? 1 : 0, active ? '启用' : '停用');
  return { id, active: active ? 1 : 0 };
}

export { ROLES, ROLES_ZH };
