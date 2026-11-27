/**
 * 数据库连接与事务助手
 * 使用 Node 22 内置 node:sqlite（DatabaseSync），零原生编译依赖。
 * SQLite 文件默认位于 data/foundation.db，可通过 FOUNDATION_DB 环境变量覆盖。
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.FOUNDATION_DB
  ? resolve(process.env.FOUNDATION_DB)
  : resolve(__dirname, '../../data/foundation.db');

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

/** 同步事务包裹：fn 抛错则整体回滚 */
export function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 获取/创建数据库目录路径（供外部引用） */
export const dbInfo = { path: DB_PATH };
