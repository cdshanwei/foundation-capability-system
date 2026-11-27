/**
 * Excel 导入导出
 * 对应设计方案 2.1："支持现有 Excel 导入导出"。
 * 使用 xlsx 库生成/解析 .xlsx。
 */
import * as XLSX from 'xlsx';
import { db } from '../db/database.js';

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

/** 导出员工主数据模板 */
export function exportEmployeeTemplate() {
  return toXlsxBuffer([{
    员工编号: 'E0001', 姓名: '示例', 所属单位ID: 'BR-A1', 岗位: '项目经理', 职级: 'P5',
  }], '员工');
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

/** 导入员工（模板：员工编号/姓名/所属单位ID/岗位/职级） */
export function importEmployees(rows) {
  let created = 0, skipped = 0, errors = [];
  for (const r of rows) {
    const empId = String(r['员工编号'] || r['employee_id'] || '').trim();
    const name = String(r['姓名'] || r['name'] || '').trim();
    const orgId = String(r['所属单位ID'] || r['org_id'] || '').trim();
    if (!empId || !name || !orgId) { skipped++; errors.push(`行缺字段: ${JSON.stringify(r)}`); continue; }
    if (!db.prepare('SELECT id FROM organization WHERE id=?').get(orgId)) { skipped++; errors.push(`组织 ${orgId} 不存在`); continue; }
    if (db.prepare('SELECT id FROM employee WHERE id=?').get(empId)) { skipped++; continue; }
    db.prepare(`
      INSERT INTO employee (id, name, org_id, position, level, status)
      VALUES (?,?,?,?,?,'active')
    `).run(empId, name, orgId, String(r['岗位'] || r['position'] || ''), String(r['职级'] || r['level'] || ''));
    created++;
  }
  return { created, skipped, errors: errors.slice(0, 20) };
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
