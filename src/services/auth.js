/**
 * 会话与鉴权
 * 简易 token 会话（内存态）。正式环境应替换为持久化会话 + HTTPS。
 * 角色矩阵对应设计方案《2.2 角色权限》。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { hashPassword } from '../db/schema.js';

// token -> userId
const sessions = new Map();

/** 密码校验（与 seed 相同算法） */
export function verifyPassword(raw, hash) {
  return hashPassword(raw) === hash;
}

/** 登录：返回 { token, user } 或抛错 */
export function login(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
  if (!user) throw new Error('账号不存在或已停用');
  if (!verifyPassword(password, user.password_hash)) throw new Error('密码错误');
  const token = randomUUID();
  sessions.set(token, user.id);
  return { token, user: publicUser(user) };
}

/** 登出 */
export function logout(token) {
  sessions.delete(token);
}

/** 按 token 取用户（带员工与组织信息） */
export function getUserByToken(token) {
  if (!token) return null;
  const userId = sessions.get(token);
  if (!userId) return null;
  const user = db.prepare(`
    SELECT u.*, e.name AS employee_name, org.name AS org_name
    FROM users u
    LEFT JOIN employee e ON e.id = u.employee_id
    LEFT JOIN organization org ON org.id = u.org_id
    WHERE u.id=? AND u.active=1
  `).get(userId);
  return user || null;
}

export function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    roles: JSON.parse(user.roles || '[]'),
    employee_id: user.employee_id,
    employee_name: user.employee_name || user.display_name,
    org_id: user.org_id,
    org_name: user.org_name,
  };
}

/** 需要登录的中间件 */
export function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : (req.query.token || null);
  const user = getUserByToken(token);
  if (!user) {
    return res.status(401).json({ error: '未登录或会话已过期' });
  }
  req.user = publicUser(user);
  req.token = token;
  next();
}

/** 角色检查：要求拥有任一角色 */
export function requireRoles(...roles) {
  return (req, res, next) => {
    const mine = new Set(req.user?.roles || []);
    if (!roles.some(r => mine.has(r))) {
      return res.status(403).json({ error: '无权执行该操作', need: roles });
    }
    next();
  };
}

/** 便利：当前用户是否拥有某角色 */
export function hasRole(user, role) {
  return (user.roles || []).includes(role);
}

/** 业务规则：同一事项回避检查（2.2 角色权限约束）
 * 例子：导师不能担任本人学员的独立主考；提交、考核、最终批准按规则回避。
 */
export function assertNoConflict(kind, { operatorId, learnerId, assessorId, submitterId }) {
  if (kind === 'assess') {
    // 考核人不得为自己的学员考核（本人是该任务学员时拒绝）
    if (assessorId === learnerId) {
      throw new Error('考核人与学员为同一人（回避规则：考核人员存在利益关系时回避）');
    }
  }
  if (kind === 'approve') {
    // 批准人不得批准本人提交的事项
    if (operatorId && submitterId && operatorId === submitterId) {
      throw new Error('提交人与批准人为同一人（回避规则：同一事项的提交和最终批准按规则回避）');
    }
    // 考核人不得复核自己的考核
    if (operatorId && assessorId && operatorId === assessorId) {
      throw new Error('考核与复核为同一人（回避规则）');
    }
  }
}

/** 工作流事件留痕（4.0 退回、补训、申诉、更换、取消均作为正式业务事件保留） */
export function logEvent(objectType, objectId, action, operatorId, fromStatus, toStatus, reason = '') {
  db.prepare(`
    INSERT INTO workflow_event (object_type, object_id, action, operator_id, from_status, to_status, reason)
    VALUES (?,?,?,?,?,?,?)
  `).run(objectType, objectId, action, operatorId, fromStatus, toStatus, reason);
}

/** 记录文件证据 */
export function addEvidence({ objectType, objectId, fileName, filePath, fileSize, mime, checksum }, operatorId) {
  db.prepare(`
    INSERT INTO evidence (object_type, object_id, file_name, file_path, file_size, mime, checksum, uploaded_by)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(objectType, objectId, fileName, filePath, fileSize || 0, mime || '', checksum || '', operatorId);
}
