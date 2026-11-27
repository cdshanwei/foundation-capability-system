/**
 * 根基能力建设与人才培养系统（二期最小可用闭环）
 * 独立 Web 业务系统：Express + SQLite (node:sqlite)
 */
import express from 'express';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiRouter } from './routes/api.js';
import { initSchema, migrateApplicationReviewV3 } from './db/schema.js';
import { seed, seedPhase3 } from './db/seed.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 3900);

// 初始化数据库（幂等）：先迁移旧结构，再建新表
migrateApplicationReviewV3();
initSchema();
try {
  seed();
} catch (e) {
  console.warn('[warn] 种子数据跳过（可能已存在）:', e.message);
}
try {
  seedPhase3();
} catch (e) {
  console.warn('[warn] 三期种子跳过（可能已存在）:', e.message);
}

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// 静态资源
app.use(express.static(PUBLIC_DIR));

// API
app.use('/api', apiRouter());

// 前端 SPA 入口（Express 5 通配符语法）
app.get('/{*splat}', (req, res) => {
  res.sendFile(resolve(PUBLIC_DIR, 'index.html'));
});

// 统一错误处理
app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ error: err.message || '服务器内部错误' });
});

app.listen(PORT, () => {
  console.log(`\n根基能力系统已启动: http://localhost:${PORT}`);
  console.log(`默认账号: admin / admin123（详见 README）\n`);
});
