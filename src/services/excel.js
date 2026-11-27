/**
 * Excel 导入导出
 * 对应设计方案 2.1："支持现有 Excel 导入导出"。
 * 使用 xlsx 库生成/解析 .xlsx。
 */
import * as XLSX from 'xlsx';
import { db } from '../db/database.js';
import { logEvent } from './auth.js';

/** 通用：将行数组转为 xlsx buffer */
export function toXlsxBuffer(rows, sheetName = 'Sheet1') {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/** 导出能力目录 */
export function exportCapabilities() {
  const rows = db.prepare(`
    SELECT c.code AS 能力编码, c.name AS 能力名称, c.department AS 归口部门,
           c.business_scenario AS 业务场景, c.apply_positions AS 适用岗位, c.specialty AS 专业,
           c.status AS 状态
    FROM capability c ORDER BY c.code
  `).all();
  return toXlsxBuffer(rows, '能力目录');
}

/** 导出员工主数据模板（含填写说明 sheet） */
export function exportEmployeeTemplate() {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([{ 员工编号: 'E0601', 姓名: '示例员工', 所属单位ID: 'BR-A1', 岗位: '交付工程师', 职级: 'P3' }]);
  ws['!cols'] = [{ wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 8 }];
  XLSX.utils.book_append_sheet(wb, ws, '员工');
  // 填写说明 sheet
  const orgs = db.prepare("SELECT id, name FROM organization WHERE valid=1 ORDER BY id").all();
  const notes = [
    ['员工批量导入模板 - 填写说明'],
    ['1. 员工编号、姓名、所属单位ID 为必填，其余可空'],
    ['2. 所属单位ID 必须为组织编号（见下方有效组织清单），已停用组织不能导入'],
    ['3. 员工编号唯一：重复编号的行会被跳过'],
    ['4. 首次导入后如需修改，请在系统内编辑，无需重复导入'],
    [''],
    ['有效组织清单（所属单位ID 取第一列）：'],
    ['组织编号', '组织名称'],
    ...orgs.map(o => [o.id, o.name]),
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(notes);
  ws2['!cols'] = [{ wch: 20 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, ws2, '填写说明');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/** 导出需求清单 */
export function exportDemands() {
  const rows = db.prepare(`
    SELECT d.id AS 需求编号, e.name AS 员工, c.code AS 能力编码, c.name AS 能力名称,
           d.target_grade AS 目标等级, d.batch AS 批次, d.business_reason AS 业务原因,
           d.need_type AS 需求类型, d.status AS 状态
    FROM learning_demand d
    JOIN employee e ON e.id=d.employee_id
    JOIN capability c ON c.id=d.capability_id
    ORDER BY d.created_at DESC
  `).all();
  return toXlsxBuffer(rows, '需求清单');
}

/** 导出人员能力档案 */
export function exportCapabilityRecords() {
  const rows = db.prepare(`
    SELECT e.id AS 员工编号, e.name AS 员工, c.code AS 能力编码, c.name AS 能力名称,
           ec.grade AS 等级, ec.status AS 状态, ec.certified_at AS 认定时间, ec.valid_until AS 有效期至
    FROM employee_capability ec
    JOIN employee e ON e.id=ec.employee_id
    JOIN capability c ON c.id=ec.capability_id
    ORDER BY ec.certified_at DESC
  `).all();
  return toXlsxBuffer(rows, '能力档案');
}

/** 导入员工（模板：员工编号/姓名/所属单位ID/岗位/职级）
 *  仅 system_admin 调用（路由层校验）；逐行校验，
 *  返回 created/skipped/errors（含已存在与组织错误明细），并写审计。
 */
export function importEmployees(rows, { operatorId } = {}) {
  let created = 0, skipped = 0, duplicate = 0, orgMissing = 0;
  const errors = [];
  const MAX_ERRS = 30;
  const pushErr = (msg) => { if (errors.length < MAX_ERRS) errors.push(msg); };

  // 预取在职/全部员工集合与组织集合（加速唯一性与组织校验）
  const allEmp = new Set(db.prepare('SELECT id FROM employee').all().map(r => r.id));
  const allOrg = new Set(db.prepare('SELECT id, valid FROM organization').all().map(r => r.id));
  const validOrg = new Set(db.prepare('SELECT id FROM organization WHERE valid=1').all().map(r => r.id));

  for (const r of rows) {
    const empId = String(r['员工编号'] || r['employee_id'] || '').trim();
    const name = String(r['姓名'] || r['name'] || '').trim();
    const orgId = String(r['所属单位ID'] || r['org_id'] || '').trim();
    const position = String(r['岗位'] || r['position'] || '').trim();
    const level = String(r['职级'] || r['level'] || '').trim();

    if (!empId && !name && !orgId && !position && !level) continue; // 全空行跳过
    if (!empId || !name || !orgId) { skipped++; pushErr(`第 ${rows.indexOf(r) + 2} 行缺字段：员工编号/姓名/所属单位ID 必填（收到：${JSON.stringify({ empId: empId || '', name: name || '', orgId: orgId || '' })}）`); continue; }
    if (!allOrg.has(orgId)) { skipped++; orgMissing++; pushErr(`第 ${rows.indexOf(r) + 2} 行：组织 ${orgId} 不存在`); continue; }
    if (!validOrg.has(orgId)) { skipped++; orgMissing++; pushErr(`第 ${rows.indexOf(r) + 2} 行：组织 ${orgId} 已停用`); continue; }
    if (allEmp.has(empId)) { skipped++; duplicate++; pushErr(`第 ${rows.indexOf(r) + 2} 行：员工编号 ${empId}（${name}）已存在，跳过`); continue; }

    db.prepare(`
      INSERT INTO employee (id, name, org_id, position, level, status)
      VALUES (?,?,?,?,?,'active')
    `).run(empId, name, orgId, position, level);
    allEmp.add(empId);
    created++;
  }
  if (created > 0) {
    logEvent('employee', `bulk_import:${created}`, 'import', operatorId || null, null, 'active', `批量导入员工 ${created} 人（跳过 ${skipped}）`);
  } else if (operatorId) {
    logEvent('employee', 'bulk_import', 'import', operatorId, null, null, `批量导入未新增（跳过 ${skipped} 行）`);
  }
  return { created, skipped, duplicate, orgMissing, errors };
}

/** 导入能力（模板：能力编码/能力名称/归口部门/业务场景/适用岗位/专业） */
export function importCapabilities(rows) {
  let created = 0, skipped = 0, errors = [];
  for (const r of rows) {
    const code = String(r['能力编码'] || r['code'] || '').trim();
    const name = String(r['能力名称'] || r['name'] || '').trim();
    const department = String(r['归口部门'] || r['department'] || '').trim();
    if (!code || !name || !department) { skipped++; errors.push(`行缺字段: ${JSON.stringify(r)}`); continue; }
    if (db.prepare('SELECT id FROM capability WHERE code=?').get(code)) { skipped++; continue; }
    const stamp = Math.floor(Math.random() * 9000 + 1000);
    const id = `C${stamp}`;
    db.prepare(`
      INSERT INTO capability (id, code, name, department, business_scenario, apply_positions, specialty, status)
      VALUES (?,?,?,?,?,?,?,'draft')
    `).run(id, code, name, department, String(r['业务场景'] || r['business_scenario'] || ''),
           String(r['适用岗位'] || r['apply_positions'] || ''), String(r['专业'] || r['specialty'] || ''));
    created++;
  }
  return { created, skipped, errors: errors.slice(0, 20) };
}

/** 通用解析上传的 xlsx */
export function parseXlsxBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: '' });
}
