/**
 * 根基能力建设与人才培养系统（二期）前端
 * 单页应用：登录 → 工作台/能力目录/导师管理/需求/匹配/培养任务/考核/档案/看板
 * 对接后端 REST API（/api/*）
 */
(() => {
  'use strict';

  // ============ 工具 ============
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = s => (s ? String(s).slice(0, 10) : '—');
  const today = () => new Date().toISOString().slice(0, 10);

  // 状态翻译
  const STATUS = {
    demand: {
      unit_pending: ['单位待审', 'amber'], biz_pending: ['业务待审', 'amber'],
      waiting: ['待匹配', 'blue'], assigned: ['已指派', 'green'],
      cancelled: ['已取消', 'gray'], completed: ['已完成', 'gray'],
    },
    task: {
      pending: ['待确认', 'amber'], confirmed: ['已确认', 'blue'], in_progress: ['培养中', 'cyan'],
      ready_to_assess: ['待考核', 'purple', '#7c3aed'], remedial: ['补训中', 'red'],
      verification: ['待应用验证', 'amber'], completed: ['已完成', 'green'], cancelled: ['已取消', 'gray'],
    },
    ver: { draft: ['草稿', 'gray'], auditing: ['审核中', 'amber'], published: ['已发布', 'green'], disabled: ['停用', 'gray'] },
    mentor: {
      applied: ['待审核', 'amber'], auditing: ['审核中', 'amber'], verified: ['已入库', 'green'], rejected: ['已拒绝', 'red'],
    },
    assessment: {
      draft: ['草稿', 'gray'], submitted: ['待复核', 'amber'], approved: ['已通过', 'green'],
      rejected: ['未通过', 'red'], reviewed: ['已复核', 'blue'],
    },
    ec: { verified: ['已认定', 'green'], expired: ['已过期', 'gray'], revoked: ['已撤销', 'red'], pending: ['申请中', 'amber'] },
  };
  const tStatus = (map, key) => {
    const v = map[key];
    return v ? `<span class="badge ${v[1]}">${v[0]}</span>` : esc(key);
  };
  // 兼容 purple 色（动态设样式）
  const tStatusSafe = (map, key) => {
    const v = map[key];
    if (!v) return esc(key);
    if (v[2]) return `<span class="badge" style="background:#f5f3ff;color:${v[2]}">${v[0]}</span>`;
    return `<span class="badge ${v[1]}">${v[0]}</span>`;
  };

  // ============ API 封装 ============
  let TOKEN = localStorage.getItem('fw_token') || '';
  let ME = null;
  let EMP_LIST = [];   // 员工列表（审批流选人用）

  async function api(method, path, body) {
    const headers = {};
    if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
    // FormData 由浏览器自动设置 multipart 边界，勿手动指定 Content-Type
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api' + path, {
      method, headers, body: isForm ? body : (body ? JSON.stringify(body) : undefined),
    });
    let data = {};
    try { data = await res.json(); } catch { /* non-json */ }
    if (res.status === 401) { logout(); throw new Error('登录已过期，请重新登录'); }
    if (!res.ok) throw new Error(data.error || `请求失败(${res.status})`);
    return data;
  }
  const get = (p) => api('GET', p);
  const post = (p, b) => api('POST', p, b);
  const put = (p, b) => api('PUT', p, b);
  const delReq = (p) => api('DELETE', p);

  // ============ 轻提示 ============
  function toast(msg, type = 'info') {
    let wrap = $('.toast-wrap');
    if (!wrap) { wrap = el('div', 'toast-wrap'); document.body.appendChild(wrap); }
    const t = el('div', `toast ${type}`, msg);
    wrap.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 320); }, 3200);
  }

  // ============ 弹窗 ============
  function openModal({ title, body, footer, width }) {
    closeModal();
    const mask = el('div', 'modal-mask show');
    const modal = el('div', width === 'lg' ? 'modal lg' : 'modal');
    const head = el('div', 'm-head');
    head.appendChild(el('div', '', title) && el('h3', '', title));
    const x = el('button', 'm-x', '×');
    x.onclick = closeModal;
    head.appendChild(x);
    modal.appendChild(head);
    const mb = el('div', 'm-body');
    if (typeof body === 'string') mb.innerHTML = body; else if (body) mb.appendChild(body);
    modal.appendChild(mb);
    if (footer) { const mf = el('div', 'm-foot'); footer.forEach(b => mf.appendChild(b)); modal.appendChild(mf); }
    mask.appendChild(modal);
    mask.onclick = (e) => { if (e.target === mask) closeModal(); };
    document.body.appendChild(mask);
    return { mask, modal, bodyEl: mb };
  }
  function closeModal() { const m = $('.modal-mask.show'); if (m) m.remove(); }

  // ============ 登录 / 登出 ============
  async function doLogin(username, password) {
    const r = await post('/auth/login', { username, password });
    TOKEN = r.token; ME = r.user;
    localStorage.setItem('fw_token', TOKEN);
    localStorage.setItem('fw_user', JSON.stringify(ME));
    renderLayout();
    nav('dashboard');
  }
  function logout() {
    TOKEN = ''; ME = null;
    localStorage.removeItem('fw_token'); localStorage.removeItem('fw_user');
    renderLogin();
  }

  function renderLogin() {
    const app = $('#app');
    const wrap = el('div', 'login-wrap');
    const card = el('div', 'login-card');
    card.innerHTML = `
      <h1>根基能力建设与人才培养系统</h1>
      <div class="sub">能力目录 · 导师匹配 · 培养 · 考核 · 档案（二期最小闭环）</div>
      <div class="err" id="loginErr"></div>
      <label>用户名</label>
      <input id="loginUser" placeholder="如 admin" autocomplete="username">
      <label>密码</label>
      <input id="loginPass" type="password" placeholder="••••••••" autocomplete="current-password">
      <button class="login-btn" id="loginBtn">登 录</button>
      <div class="hint">测试账号：admin / admin123（系统管理员）<br>coord / admin123（统筹办）· mentor / admin123（导师）</div>
    `;
    wrap.appendChild(card);
    app.innerHTML = ''; app.appendChild(wrap);
    const errBox = $('#loginErr');
    const doSubmit = async () => {
      errBox.style.display = 'none';
      try { await doLogin($('#loginUser').value.trim(), $('#loginPass').value); }
      catch (e) { errBox.textContent = e.message; errBox.style.display = 'block'; }
    };
    $('#loginBtn').onclick = doSubmit;
    $('#loginPass').addEventListener('keydown', e => { if (e.key === 'Enter') doSubmit(); });
  }

  // ============ 布局 ============
  // 菜单授权矩阵：roles 缺省表示登录可见；system_admin 恒全可见。
  // 对照后端 requireRoles：只对「管理/操作型」菜单做前端可见性收敛，
  // 查询型页面（工作台/能力目录/导师/需求/档案/看板/指标）保持登录可见。
  const NAV_ITEMS = [
    { id: 'dashboard', label: '工作台', icon: '▦' },
    { id: 'capabilities', label: '能力目录', icon: '▤' },
    { id: 'mentors', label: '导师管理', icon: '◎' },
    { id: 'demands', label: '培养需求', icon: '✎' },
    // 匹配引擎：仅管理与统筹可运行（后端 /demands/:id/match 对 unit_admin/coordinator/branch_head 开放）
    { id: 'match', label: '导师匹配', icon: '⇄', roles: ['system_admin', 'coordinator', 'unit_admin', 'branch_head'] },
    // 培养任务：导师可推进，学员仅查看自己
    { id: 'assignments', label: '培养任务', icon: '☰', roles: ['system_admin', 'coordinator', 'unit_admin', 'branch_head', 'mentor'] },
    // 审批中心：我的待办（审批人）与我发起的（发起人）
    { id: 'approvals', label: '审批中心', icon: '⚖', roles: ['system_admin', 'coordinator', 'unit_admin', 'branch_head', 'mentor', 'assessor', 'hr', 'business', 'finance'] },
    // 独立考核：主考/管理/统筹；学员不可发起
    { id: 'assessments', label: '独立考核', icon: '✓', roles: ['system_admin', 'coordinator', 'unit_admin', 'branch_head', 'mentor', 'assessor'] },
    { id: 'profiles', label: '能力档案', icon: '▣' },
    { id: 'report', label: '统计看板', icon: '◫' },
    // 知识成果：创建需 mentor/coordinator，审核需 business
    { id: 'knowledge', label: '知识成果', icon: '📚', roles: ['system_admin', 'coordinator', 'business', 'unit_admin', 'branch_head', 'mentor'] },
    // 应用复评：登记需多角色，审核 coordinator/business
    { id: 'applications', label: '应用复评', icon: '🏗', roles: ['system_admin', 'coordinator', 'business', 'unit_admin', 'branch_head', 'mentor', 'learner'] },
    // 激励预算：财务/HR/统筹/单位管理员
    { id: 'incentives', label: '激励预算', icon: '💰', roles: ['system_admin', 'coordinator', 'unit_admin', 'hr', 'finance'] },
    { id: 'metrics', label: '管理指标', icon: '📊' },
    // 系统管理三件套：仅系统管理员/HR/统筹办
    { id: 'orgs', label: '组织管理', icon: '🏛', roles: ['system_admin', 'coordinator', 'hr'] },
    { id: 'sysusers', label: '员工管理', icon: '👥', roles: ['system_admin', 'coordinator', 'hr', 'unit_admin'] },
    { id: 'accounts', label: '账号管理', icon: '🔐', roles: ['system_admin', 'coordinator', 'hr'] },
  ];

  const myRoles = () => ME?.roles || [];
  const hasRole = (...rs) => myRoles().some(r => rs.includes(r));
  const canSee = (it) => !it.roles || myRoles().some(r => (it.roles || []).includes(r));

  function renderLayout() {
    const app = $('#app');
    const layout = el('div', 'layout');
    // 侧栏
    const sb = el('aside', 'sidebar');
    const brand = el('div', 'brand');
    brand.innerHTML = '根基能力系统<small>二期 · 人才培养闭环</small>';
    sb.appendChild(brand);
    const navEl = el('nav');
    NAV_ITEMS.filter(canSee).forEach(it => {
      const a = el('a', '', `${it.icon} ${it.label}`);
      a.dataset.route = it.id;
      a.onclick = () => nav(it.id);
      navEl.appendChild(a);
    });
    sb.appendChild(navEl);
    const userBox = el('div', 'user');
    const roles = (ME?.roles || []).map(r => r.replace('_', ' ')).join(' / ') || '—';
    userBox.innerHTML = `<div class="name">${esc(ME?.display_name || ME?.employee_name || '')}</div><div class="role">${esc(roles)}</div>`;
    const logoutBtn = el('div', 'logout', '退出登录');
    logoutBtn.onclick = logout;
    userBox.appendChild(logoutBtn);
    sb.appendChild(userBox);
    // 主区
    const main = el('main', 'main');
    main.id = 'page';
    layout.appendChild(sb);
    layout.appendChild(main);
    app.innerHTML = ''; app.appendChild(layout);
  }

  function nav(route) {
    $$('.sidebar nav a').forEach(a => a.classList.toggle('active', a.dataset.route === route));
    const page = $('#page');
    page.innerHTML = '<div class="boot-tip">加载中…</div>';
    const item = NAV_ITEMS.find(x => x.id === route);
    if (item && !canSee(item)) {
      page.innerHTML = '<div class="empty-state" style="padding:60px;text-align:center">您没有访问该页面的权限（该页面仅部分角色可用）</div>';
      return;
    }
    (ROUTES[route] || ROUTES.dashboard)(page);
  }

  function nav(route) {
    $$('.sidebar nav a').forEach(a => a.classList.toggle('active', a.dataset.route === route));
    const page = $('#page');
    page.innerHTML = '<div class="boot-tip">加载中…</div>';
    (ROUTES[route] || ROUTES.dashboard)(page);
  }

  // ============ 页面路由表 ============
  const ROUTES = {};

  // ---------------- 导师匹配 ----------------
  ROUTES.match = async function (page) {
    const [demands, emps, mentors] = await Promise.all([get('/demands?status=waiting'), get('/employees'), get('/mentors')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>导师匹配</h2><div class="desc">待匹配需求 → 运行匹配引擎（硬性筛选 + 可解释排序 + 容量控制 + 回避校验）</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    card.innerHTML = '<div class="card-head">待匹配需求</div>';
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>需求</th><th>员工</th><th>能力</th><th>等级</th><th>批次</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    const list = (demands.items || []).filter(d => d.status === 'waiting');
    list.forEach(d => {
      const tr = el('tr');
      tr.innerHTML = `<td><b>${esc(d.id)}</b></td><td>${esc(d.employee_name || d.employee_id)}</td>
        <td>${esc(d.cap_name || d.capability_id)}</td><td>${esc(d.target_grade)}</td><td>${esc(d.batch || '')}</td><td></td>`;
      const act = $('td:last-child', tr);
      const btn = el('button', 'btn sm primary', '智能匹配');
      btn.onclick = () => matchingResult(d.id);
      act.appendChild(btn);
      tb.appendChild(tr);
    });
    if (!list.length) tb.innerHTML = '<tr><td colspan="6" class="empty">当前没有待匹配需求</td></tr>';
    card.appendChild(t);
    page.appendChild(card);
  };

  async function matchingResult(demandId) {
    const [d, m] = await Promise.all([get(`/demands/${demandId}`), get(`/demands/${demandId}/match`)]);
    closeModal();
    const body = el('div');
    const info = el('div', 'detail-list');
    info.innerHTML = `
      <div class="dl"><span class="k">需求</span><span class="v">${esc(d.id)}</span></div>
      <div class="dl"><span class="k">员工</span><span class="v">${esc(d.employee_name || '')}（当前：${esc(d.current_level || '—')}）</span></div>
      <div class="dl"><span class="k">能力</span><span class="v">${esc(d.cap_name || '')} → ${esc(d.target_grade)}</span></div>
      <div class="dl"><span class="k">批次</span><span class="v">${esc(d.batch || '—')}</span></div>`;
    body.appendChild(info);

    const cands = m.candidates || [];
    body.appendChild(el('div', 'card-head', `推荐导师（${cands.length} 位，按适配度排序）`));
    cands.forEach(c => {
      const cdiv = el('div', 'card'); cdiv.style.padding = '12px 16px';
      const capUse = c.capacity ? `${c.capacity.used}/${c.capacity.total}` : '—';
      let html = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div><b>${esc(c.mentor_name)}</b> <span class="tag">${esc(c.employee_id)}</span>
        <span class="tag">单位：${esc(c.org_name || '')}</span>
        <span class="tag">容量 ${capUse}</span></div>
        <div><span class="badge blue">适配度 ${c.score != null ? c.score : '—'}</span></div></div>`;
      html += '<div style="margin-top:8px">';
      (c.match_reasons || []).forEach(r => { html += `<div class="reason-chip"><span class="ok">✓</span> ${esc(r)}</div>`; });
      (c.miss_reasons || []).forEach(r => { html += `<div class="reason-chip"><span class="bad">✗</span> ${esc(r)}</div>`; });
      html += '</div>';
      if ((c.miss_reasons || []).length === 0) {
        const confirmBtn = el('button', 'btn sm success', '指派该导师');
        confirmBtn.style.marginTop = '8px';
        confirmBtn.onclick = async () => {
          try {
            const ta = await post('/assignments', { demandId, mentorId: c.employee_id, startDate: today(), endDate: '', practicalTask: '' });
            const cf = await post(`/assignments/${ta.id}/confirm`, { by: 'unit' });
            toast(`已指派 ${c.mentor_name}，任务 ${ta.id} 确认成功`);
            closeModal(); nav('assignments');
          } catch (e) { toast(e.message, 'err'); }
        };
        cdiv.appendChild(confirmBtn);
      }
      cdiv.insertAdjacentHTML('afterbegin', html);
      body.appendChild(cdiv);
    });
    const rejected = m.rejected || [];
    if (rejected.length) {
      body.appendChild(el('div', 'card-head', `被筛选掉的候选（${rejected.length}）`));
      const rt = el('table', 'tbl');
      rt.innerHTML = '<thead><tr><th>导师</th><th>未满足条件</th></tr></thead><tbody></tbody>';
      const rtb = $('tbody', rt);
      rejected.forEach(r => {
        const tr = el('tr');
        tr.innerHTML = `<td>${esc(r.mentor_name || r.employee_id)}</td><td>${(r.problems || []).map(p => `<span class="reason-chip"><span class="bad">✗</span> ${esc(p.detail || p)}</span>`).join('')}</td>`;
        rtb.appendChild(tr);
      });
      body.appendChild(rt);
    }
    if (!cands.length && !rejected.length) body.appendChild(el('div', 'empty-state', `<div class="big">∅</div>${esc(m.no_mentor_reason || '暂无匹配结果')}`));
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `匹配结果 · ${d.id}`, body, footer, width: 'lg' });
  }

  // ---------------- 培养任务 ----------------
  ROUTES.assignments = async function (page) {
    const [data, emps] = await Promise.all([get('/assignments'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>培养任务</h2><div class="desc">立项锁定已发布标准 → 三方确认 → 培养 → 送考 → 考核 → 应用验证</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<span>状态：</span><select id="taskFilter">
      <option value="">全部</option><option value="pending">待确认</option><option value="confirmed">已确认</option>
      <option value="in_progress">培养中</option><option value="ready_to_assess">待考核</option>
      <option value="remedial">补训中</option><option value="verification">待应用验证</option><option value="completed">已完成</option>
    </select><span style="margin-left:auto;color:var(--gray-400);font-size:12px">共 ${(data.items || []).length} 条</span>`;
    card.appendChild(bar);

    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>任务号</th><th>学员</th><th>能力</th><th>等级</th><th>主导师</th><th>状态</th><th>起止</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    const renderRows = () => {
      tb.innerHTML = '';
      const f = $('#taskFilter').value;
      const rows = (data.items || []).filter(x => !f || x.status === f);
      rows.forEach(a => {
        const tr = el('tr');
        tr.innerHTML = `<td><b>${esc(a.id)}</b></td><td>${esc(a.learner_name || a.learner_id)}</td>
          <td>${esc(a.cap_name || '')}</td><td>${esc(a.grade)}</td><td>${esc(a.mentor_name || a.mentor_id)}</td>
          <td>${tStatusSafe(STATUS.task, a.status)}</td><td>${fmtDate(a.start_date)} ~ ${fmtDate(a.end_date)}</td><td></td>`;
        const act = $('td:last-child', tr);
        const btn = el('button', 'btn sm', '详情/推进');
        btn.onclick = () => taskDetail(a.id);
        act.appendChild(btn);
        tb.appendChild(tr);
      });
      if (!rows.length) tb.innerHTML = '<tr><td colspan="8" class="empty">暂无任务</td></tr>';
    };
    card.appendChild(t);
    page.appendChild(card);
    $('#taskFilter').onchange = renderRows;
    renderRows();
  };

  async function taskDetail(id) {
    const a = await get(`/assignments/${id}`);
    const body = el('div');
    const dl = el('div', 'detail-list');
    dl.innerHTML = `
      <div class="dl"><span class="k">任务号</span><span class="v">${esc(a.id)}</span></div>
      <div class="dl"><span class="k">学员</span><span class="v">${esc(a.learner_name || a.learner_id)}</span></div>
      <div class="dl"><span class="k">主导师</span><span class="v">${esc(a.mentor_name || a.mentor_id)}</span></div>
      <div class="dl"><span class="k">能力</span><span class="v">${esc(a.cap_name || '')} → ${esc(a.grade)}</span></div>
      <div class="dl"><span class="k">标准版本</span><span class="v">${esc(a.version_no || '')}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(STATUS.task, a.status)}</span></div>
      <div class="dl"><span class="k">开始日期</span><span class="v">${fmtDate(a.start_date)}</span></div>
      <div class="dl"><span class="k">结束日期</span><span class="v">${fmtDate(a.end_date)}</span></div>
      <div class="dl"><span class="k">培养材料</span><span class="v">${esc(a.materials || '—')}</span></div>
      <div class="dl"><span class="k">实操任务</span><span class="v">${esc(a.practical_task || '—')}</span></div>`;
    body.appendChild(dl);

    // 状态推进
    const flow = el('div', 'card-head', '状态推进');
    body.appendChild(flow);
    const progress = el('div', 'progress');
    progress.style.padding = '4px 4px 8px';
    const actions = {
      pending: [['confirm', '确认（占容量）']],
      confirmed: [['in_progress', '开始培养'], ['cancelled', '取消']],
      in_progress: [['ready_to_assess', '导师建议送考'], ['remedial', '转为补训'], ['cancelled', '取消']],
      ready_to_assess: [['remedial', '退回补训'], ['completed', '标记完成']],
      remedial: [['in_progress', '重新培养'], ['ready_to_assess', '再次送考']],
      verification: [['completed', '应用验证通过→完成'], ['remedial', '退回补训']],
    };
    (actions[a.status] || []).forEach(([to, label]) => {
      const b = el('button', to === 'cancelled' ? 'btn sm danger' : (to === 'confirm' ? 'btn sm success' : 'btn sm'), label);
      b.onclick = async () => {
        try {
          if (to === 'confirm') {
            await post(`/assignments/${a.id}/confirm`, { by: 'unit' });
          } else {
            await post(`/assignments/${a.id}/transition`, { to });
          }
          toast(`已执行：${label}`); closeModal(); taskDetail(id);
        } catch (e) { toast(e.message, 'err'); }
      };
      progress.appendChild(b);
    });
    if (!(actions[a.status] || []).length) progress.appendChild(el('span', '', '（终态，无后续动作）'));
    body.appendChild(progress);
    // 审批流程面板
    const flowHost = el('div'); flowHost.id = 'flowHost';
    body.appendChild(flowHost);
    renderApprovalFlow(flowHost, {
      objectType: 'assignment', objectId: a.id,
      title: '培养任务立项审批',
      _refresh: () => taskDetail(a.id),
    });
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `培养任务 · ${a.id}`, body, footer, width: 'lg' });
  }
  // ---------------- 审批中心（我的待办 / 我发起的） ----------------
  const OBJ_TYPE_LABEL = { assignment: '培养任务', learning_demand: '培养需求', assessment: '考核单', capability_version: '能力版本' };
  ROUTES.approvals = async function (page) {
    const [todos, mined] = await Promise.all([get('/approvals/todos'), get('/approvals/mine')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>审批中心</h2><div class="desc">我的待审批任务（审批人）与发起的审批流（流程链可视化）</div></div>`;
    page.appendChild(head);

    // 待办一览
    const card = el('div', 'card');
    card.appendChild(el('div', 'card-head', `待我审批（${todos.items.length}）`));
    const t1 = el('table', 'tbl');
    t1.innerHTML = `<thead><tr><th>流程</th><th>对象</th><th>发起人</th><th>当前节点</th><th>发起时间</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb1 = $('tbody', t1);
    (todos.items || []).forEach(f => {
      const me = ME?.employee_id;
      const cur = (f.nodes || []).find(n => n.step_no === f.current_step);
      const tr = el('tr');
      tr.innerHTML = `<td><b>${esc(f.title || '')}</b></td>
        <td>${esc(OBJ_TYPE_LABEL[f.object_type] || f.object_type)} · ${esc(f.object_id)}</td>
        <td>${esc(f.creator_name || f.creator_id)}</td>
        <td>第 ${f.current_step}/${(f.nodes || []).length} 级 · ${esc(cur?.approver_name || '')}</td>
        <td>${fmtDate(f.created_at)}</td><td></td>`;
      const act = $('td:last-child', tr);
      const goBtn = el('button', 'btn sm success', '去审批');
      goBtn.onclick = () => openObjectForApproval(f);
      act.appendChild(goBtn);
      tb1.appendChild(tr);
    });
    if (!(todos.items || []).length) t1.querySelector('tbody').innerHTML = '<tr><td colspan="6" class="empty">暂无待我审批的流程 🎉</td></tr>';
    card.appendChild(t1);
    page.appendChild(card);

    // 我发起的
    const card2 = el('div', 'card');
    card2.appendChild(el('div', 'card-head', `我发起的（${mined.items.length}）`));
    const t2 = el('table', 'tbl');
    t2.innerHTML = `<thead><tr><th>流程</th><th>对象</th><th>状态</th><th>进度</th><th>发起时间</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb2 = $('tbody', t2);
    (mined.items || []).forEach(f => {
      const [fLabel, fCls] = FLOW_STYLE[f.status] || [f.status, 'gray'];
      const done = (f.nodes || []).filter(n => n.status === 'approved').length;
      const total = (f.nodes || []).length;
      const tr = el('tr');
      tr.innerHTML = `<td><b>${esc(f.title || '')}</b></td>
        <td>${esc(OBJ_TYPE_LABEL[f.object_type] || f.object_type)} · ${esc(f.object_id)}</td>
        <td><span class="badge ${fCls}">${fLabel}</span></td>
        <td>${done}/${total} 级已通过</td>
        <td>${fmtDate(f.created_at)}</td><td></td>`;
      const act = $('td:last-child', tr);
      const view = el('button', 'btn sm', '查看链路');
      view.onclick = () => viewFlowModal(f);
      act.appendChild(view);
      if (f.status === 'running') {
        const wd = el('button', 'btn sm warn', '撤回');
        wd.onclick = async () => { try { await post(`/approvals/${f.id}/withdraw`); toast('已撤回'); nav('approvals'); } catch (e) { toast(e.message, 'err'); } };
        act.appendChild(wd);
      }
      tb2.appendChild(tr);
    });
    if (!(mined.items || []).length) t2.querySelector('tbody').innerHTML = '<tr><td colspan="6" class="empty">暂无发起的审批流</td></tr>';
    card2.appendChild(t2);
    page.appendChild(card2);

    // 我处理过的（历史）
    page.appendChild(el('div', 'card', ''));
  };

  /** 按单据打开详情（用于审批场景跳转） */
  function openObjectForApproval(f) {
    switch (f.object_type) {
      case 'assignment': return taskDetail(f.object_id);
      case 'learning_demand': return demandDetail(f.object_id);
      case 'assessment': {
        // 拉取考核单详情后打开评分弹窗
        get(`/assessments/${f.object_id}`).then(a => {
          const refresh = () => { const d = openModal({ title: `考核单 · ${a.id}`, body: assessmentForm(a, refresh), footer: [], width: 'lg' }); if (a.status === 'draft') d.modal.querySelector('.m-foot').appendChild(assessmentSubmitBtn(a)); };
          const d = openModal({ title: `考核单 · ${a.id}`, body: assessmentForm(a, refresh), footer: [], width: 'lg' });
          if (a.status === 'draft') d.modal.querySelector('.m-foot').appendChild(assessmentSubmitBtn(a));
        }).catch(e => toast(e.message, 'err'));
        return;
      }
      case 'capability_version': {
        // 找所属能力
        get(`/approvals/${f.id}`).then(flow => {
          const v = flow.obj;
          // 需要 capId：从能力列表找
          get('/capabilities').then(caps => {
            const c = (caps.items || []).find(x => (x.versions || []).some(vv => vv.id === f.object_id));
            if (c) versionApprovalModal(c.id, v);
            else toast('未找到所属能力', 'err');
          }).catch(() => toast('加载失败', 'err'));
        });
        return;
      }
      default: toast('暂不支持该对象类型', 'err');
    }
  }

  /** 只读查看流程链路弹窗 */
  function viewFlowModal(f) {
    const body = el('div');
    const meta = el('div');
    const [fLabel, fCls] = FLOW_STYLE[f.status] || [f.status, 'gray'];
    meta.innerHTML = `<b>${esc(f.title || '')}</b> <span class="badge ${fCls}">${fLabel}</span>
      <div style="color:#888;font-size:12px;margin:6px 0">对象：${esc(OBJ_TYPE_LABEL[f.object_type] || f.object_type)} ${esc(f.object_id)} · 发起人 ${esc(f.creator_name || f.creator_id)}</div>`;
    body.appendChild(meta);
    body.appendChild(flowChain(f));
    const footer = [(() => { const b = el('button', 'btn', '关闭'); b.onclick = closeModal; return b; })()];
    openModal({ title: '审批链路', body, footer, width: 'lg' });
  }

  ROUTES.mentors = async function (page) {    const data = await get('/mentors');
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>导师管理</h2><div class="desc">导师资格入库（须具备对应能力认定证明）、容量与带教状态</div></div>`;
    const addBtn = el('button', 'btn primary', '+ 申请导师入库');
    addBtn.onclick = () => mentorForm();
    const acts = el('div', 'page-actions'); acts.appendChild(addBtn);
    head.appendChild(acts);
    page.appendChild(head);

    const card = el('div', 'card');
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>导师</th><th>单位</th><th>岗位</th><th>可带教能力</th><th>等级</th><th>状态</th><th>容量</th><th>在用/总量</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    (data.items || []).forEach(m => {
      const tr = el('tr');
      const capStr = m.capability_name ? `${esc(m.capability_name)} (${esc(m.teachable_grades || '')})` : '—';
      tr.innerHTML = `<td><b>${esc(m.employee_name || m.employee_id)}</b><br><small>${esc(m.employee_id)}</small></td>
        <td>${esc(m.org_name || '')}</td><td>${esc(m.position || '')}</td><td>${capStr}</td>
        <td>${esc(m.grade || '')}</td><td>${tStatusSafe(STATUS.mentor, m.status)}</td>
        <td>${m.total_slots != null ? m.total_slots : '—'}</td>
        <td>${m.used_slots != null ? `${m.used_slots}/${m.total_slots}` : '—'}</td><td></td>`;
      const act = $('td:last-child', tr);
      if (m.status === 'applied' || m.status === 'auditing') {
        const ok = el('button', 'btn sm success', '审核通过');
        ok.onclick = async () => { try { await post(`/mentors/${m.id}/review`, { approve: true }); toast('已入库'); nav('mentors'); } catch (e) { toast(e.message, 'err'); } };
        act.appendChild(ok);
      }
      tb.appendChild(tr);
    });
    if (!(data.items || []).length) tb.innerHTML = '<tr><td colspan="9" class="empty">暂无导师</td></tr>';
    card.appendChild(t);
    page.appendChild(card);
  };

  async function mentorForm() {
    // 需要员工列表 + 能力列表
    const [emps, caps] = [await get('/employees'), await get('/capabilities')];
    const body = el('div', 'form-grid');
    body.innerHTML = `
      <div class="form-item"><label class="req">员工</label><select id="mEmp">${(emps.items || []).map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.id)})</option>`).join('')}</select></div>
      <div class="form-item"><label class="req">能力</label><select id="mCap">${(caps.items || []).map(c => `<option value="${esc(c.code || c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="form-item"><label class="req">可带教等级</label><input id="mGrade" placeholder="如 L2，逗号分隔"></div>
      <div class="form-item"><label>教学评价</label><input id="mEval" placeholder="如：年度评教优秀"></div>
      <div class="form-item" style="grid-column:span 2"><label>意向说明</label><textarea id="mWill" placeholder="带教意向/经验"></textarea></div>`;
    const footer = [];
    const cancel = el('button', 'btn', '取消'); cancel.onclick = closeModal; footer.push(cancel);
    const save = el('button', 'btn primary', '提交申请');
    save.onclick = async () => {
      try {
        await post('/mentors', {
          employeeId: $('#mEmp').value, capabilityId: $('#mCap').value,
          grade: $('#mGrade').value.trim(), teachingEval: $('#mEval').value.trim(), will: $('#mWill').value.trim(),
        });
        toast('已提交导师入库申请'); closeModal(); nav('mentors');
      } catch (e) { toast(e.message, 'err'); }
    };
    footer.push(save);
    openModal({ title: '导师入库申请', body, footer });
  }

  // ---------------- 培养需求 ----------------
  ROUTES.demands = async function (page) {
    const [data, emps, caps, orgs] = await Promise.all([get('/demands'), get('/employees'), get('/capabilities'), get('/employees/orgs/all')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>培养需求</h2><div class="desc">员工能力差距申报 → 单位/业务审核 → 待匹配</div></div>`;
    const addBtn = el('button', 'btn primary', '+ 新增需求');
    addBtn.onclick = () => demandForm(emps, caps, orgs);
    const acts = el('div', 'page-actions'); acts.appendChild(addBtn);
    head.appendChild(acts);
    page.appendChild(head);

    // 状态筛选
    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<span>状态：</span><select id="demandFilter">
      <option value="">全部</option>
      <option value="unit_pending">单位待审</option>
      <option value="biz_pending">业务待审</option>
      <option value="waiting">待匹配</option>
      <option value="assigned">已指派</option>
    </select>`;
    card.appendChild(bar);

    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>编号</th><th>员工</th><th>能力</th><th>目标等级</th><th>批次</th><th>状态</th><th>业务理由</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    const statusMap = { ...STATUS.demand };
    const renderRows = () => {
      tb.innerHTML = '';
      const f = $('#demandFilter').value;
      const rows = (data.items || []).filter(d => !f || d.status === f);
      rows.forEach(d => {
        const tr = el('tr');
        tr.innerHTML = `<td><b>${esc(d.id)}</b></td><td>${esc(d.employee_name || d.employee_id)}</td>
          <td>${esc(d.cap_name || d.capability_id)}</td><td>${esc(d.target_grade)}</td><td>${esc(d.batch || '')}</td>
          <td>${tStatusSafe(statusMap, d.status)}</td><td style="max-width:200px">${esc(d.business_reason || '')}</td><td></td>`;
        const act = $('td:last-child', tr);
        // 状态流转按钮（单位/业务审核：单位管理员、分公司负责人、统筹、系统管理员）
        if (hasRole('system_admin', 'coordinator', 'unit_admin', 'branch_head')) {
          if (d.status === 'unit_pending') {
            const b = el('button', 'btn sm', '单位审核→通过'); b.onclick = async () => { try { await post(`/demands/${d.id}/transition`, { to: 'biz_pending' }); toast('已转业务审核'); nav('demands'); } catch (e) { toast(e.message, 'err'); } }; act.appendChild(b);
          } else if (d.status === 'biz_pending') {
            const b = el('button', 'btn sm', '业务审核→待匹配'); b.onclick = async () => { try { await post(`/demands/${d.id}/transition`, { to: 'waiting' }); toast('已进入待匹配'); nav('demands'); } catch (e) { toast(e.message, 'err'); } }; act.appendChild(b);
          }
        }
        const detail = el('button', 'btn sm', '详情'); detail.onclick = () => demandDetail(d.id); act.appendChild(detail);
        if (d.status === 'waiting' && hasRole('system_admin', 'coordinator', 'unit_admin', 'branch_head')) {
          const match = el('button', 'btn sm primary', '匹配导师'); match.onclick = () => { nav('match'); }; // 匹配页统一处理
          act.appendChild(match);
        }
        tb.appendChild(tr);
      });
      if (!rows.length) tb.innerHTML = '<tr><td colspan="8" class="empty">暂无需求</td></tr>';
    };
    card.appendChild(t);
    page.appendChild(card);
    $('#demandFilter').onchange = renderRows;
    renderRows();
  };

  async function demandDetail(id) {
    const d = await get(`/demands/${id}`);
    const body = el('div');
    const dl = el('div', 'detail-list');
    dl.innerHTML = `
      <div class="dl"><span class="k">需求编号</span><span class="v">${esc(d.id)}</span></div>
      <div class="dl"><span class="k">员工</span><span class="v">${esc(d.employee_name || d.employee_id)}</span></div>
      <div class="dl"><span class="k">能力</span><span class="v">${esc(d.cap_name || '')}</span></div>
      <div class="dl"><span class="k">目标等级</span><span class="v">${esc(d.target_grade)}</span></div>
      <div class="dl"><span class="k">批次</span><span class="v">${esc(d.batch || '—')}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(STATUS.demand, d.status)}</span></div>
      <div class="dl"><span class="k">当前等级</span><span class="v">${esc(d.current_level || '—')}</span></div>
      <div class="dl"><span class="k">目标日期</span><span class="v">${fmtDate(d.target_date)}</span></div>
      <div class="dl"><span class="k">可用学时</span><span class="v">${d.available_hours ?? 0} h</span></div>
      <div class="dl"><span class="k">业务理由</span><span class="v">${esc(d.business_reason || '—')}</span></div>
      <div class="dl"><span class="k">项目载体</span><span class="v">${esc(d.project_carrier || '—')}</span></div>
      <div class="dl"><span class="k">岗位应用</span><span class="v">${esc(d.position_use || '—')}</span></div>`;
    body.appendChild(dl);
    const flowHost = el('div'); flowHost.id = 'flowHost';
    body.appendChild(flowHost);
    renderApprovalFlow(flowHost, { objectType: 'learning_demand', objectId: d.id, title: '培养需求审批', _refresh: () => demandDetail(id) });
    openModal({ title: `需求详情 · ${d.id}`, body, width: 'lg' });
  }

  function demandForm(emps, caps, orgs) {
    const body = el('div', 'form-grid');
    body.innerHTML = `
      <div class="form-item"><label class="req">员工</label><select id="dEmp">${(emps.items || []).map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.id)})</option>`).join('')}</select></div>
      <div class="form-item"><label class="req">能力</label><select id="dCap">${(caps.items || []).map(c => `<option value="${esc(c.code || c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="form-item"><label class="req">目标等级</label><input id="dGrade" placeholder="L1/L2/L3"></div>
      <div class="form-item"><label>批次</label><input id="dBatch" placeholder="如 2026-B1"></div>
      <div class="form-item"><label>单位</label><select id="dOrg">${(orgs.items || []).filter(o => o.type === 'branch').map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></div>
      <div class="form-item"><label>目标日期</label><input id="dDate" type="date"></div>
      <div class="form-item"><label>可用学时</label><input id="dHours" type="number" value="0"></div>
      <div class="form-item" style="grid-column:span 2"><label>业务理由</label><textarea id="dReason" placeholder="业务需要/绩效短板…"></textarea></div>
      <div class="form-item"><label>项目载体</label><input id="dProject" placeholder="拟参与项目"></div>
      <div class="form-item"><label>岗位应用</label><input id="dUse" placeholder="认定后用于哪个岗位要求"></div>`;
    const footer = [];
    const cancel = el('button', 'btn', '取消'); cancel.onclick = closeModal; footer.push(cancel);
    const save = el('button', 'btn primary', '创建需求');
    save.onclick = async () => {
      try {
        await post('/demands', {
          employeeId: $('#dEmp').value, capabilityId: $('#dCap').value,
          targetGrade: $('#dGrade').value.trim(), batch: $('#dBatch').value.trim(), orgId: $('#dOrg').value,
          targetDate: $('#dDate').value || null, availableHours: Number($('#dHours').value || 0),
          businessReason: $('#dReason').value.trim(), projectCarrier: $('#dProject').value.trim(), positionUse: $('#dUse').value.trim(),
        });
        toast('需求已创建（单位待审）'); closeModal(); nav('demands');
      } catch (e) { toast(e.message, 'err'); }
    };
    footer.push(save);
    openModal({ title: '新增培养需求', body, footer, width: 'lg' });
  }

  // ---------------- 工作台 ----------------
  ROUTES.dashboard = async function (page) {
    const dash = await get('/dashboard');
    const s = dash.summary || {};
    const cards = el('div', 'cards');
    const defs = [
      ['能力总数', s.capability_count, '发布 ' + s.published_capability],
      ['员工', s.employee_count, '在册'],
      ['在库导师', s.mentor_count, '容量 ' + s.capacity_total],
      ['培养需求', s.demand_count, '待匹配 ' + s.waiting_demand],
      ['在途任务', s.active_assignment, '共 ' + s.assignment_count],
      ['认定档案', s.verified_capability_records, '条认证记录'],
      ['考核单', s.assessment_count, '通过 ' + s.passed_assessment],
    ];
    defs.forEach(([label, num, sub]) => {
      const c = el('div', 'stat-card accent');
      c.innerHTML = `<div class="num">${num ?? 0}</div><div class="label">${label} · ${sub}</div>`;
      cards.appendChild(c);
    });
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>工作台</h2><div class="desc">${dash.org?.title || '全公司'} · 能力建设与人才培养总览</div></div>`;
    page.appendChild(head);
    page.appendChild(cards);

    // 六个关键问题（4.3 看板）
    const qa = el('div', 'qa-grid');
    const qs = dash.six_questions || {};
    Object.values(qs).forEach(q => {
      const c = el('div', 'qa-card');
      c.innerHTML = `<div class="q">${esc(q.label)}</div><div class="a">${esc(q.total != null ? q.total : (q.verified ?? q.passed ?? 0))}</div>`;
      if (q.published != null) c.innerHTML += `<div class="bar"><i style="width:${Math.min(100, Math.round(q.published / Math.max(1, q.total) * 100))}%"></i></div><div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">已发布 ${q.published}/${q.total}</div>`;
      if (q.verified != null) c.innerHTML += `<div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">已认定 ${q.verified} 条</div>`;
      if (q.demands != null) c.innerHTML += `<div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">在途需求 ${q.demands} 条</div>`;
      if (q.verified_mentors != null) c.innerHTML += `<div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">在库导师 ${q.verified_mentors} 人</div>`;
      if (q.passed != null) c.innerHTML += `<div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">考核通过 ${q.passed} 单</div>`;
      if (q.applications != null) c.innerHTML += `<div style="font-size:11.5px;color:var(--gray-400);margin-top:4px">岗位应用 ${q.applications} 例</div>`;
      qa.appendChild(c);
    });
    if (Object.keys(qs).length) {
      const card = el('div', 'card');
      card.innerHTML = '<div class="card-head">六个关键问题读数</div>';
      const body = el('div', 'card-body'); body.appendChild(qa); card.appendChild(body);
      page.appendChild(card);
    }

    // 审批待办快捷入口
    try {
      const td = await get('/approvals/todos');
      if ((td.items || []).length) {
        const banner = el('div', 'card');
        banner.style.cssText = 'border-color:var(--amber,#f0ad4e);background:#fffbf0;margin-top:14px';
        banner.innerHTML = `<div style="display:flex;align-items:center;gap:12px;padding:2px 4px">
          <span style="font-size:22px">⚖</span>
          <div><b>${td.items.length} 条待我审批</b><div style="font-size:12px;color:#888">${(td.items.slice(0,3).map(f => `${esc(f.title || f.object_id)}`).join(' ・ '))}</div></div>
          <button class="btn sm primary" style="margin-left:auto" id="goApprovals">去审批中心 →</button>
        </div>`;
        banner.querySelector('#goApprovals').onclick = () => nav('approvals');
        page.appendChild(banner);
      }
    } catch {}

    // 最近动态
    const ev = await get('/dashboard/events?limit=12');
    const evCard = el('div', 'card');
    evCard.innerHTML = '<div class="card-head">最近动态</div>';
    const t = el('table', 'tbl');
    t.innerHTML = '<thead><tr><th>类型</th><th>对象</th><th>动作</th><th>状态</th><th>时间</th><th>操作人</th></tr></thead><tbody></tbody>';
    const tb = $('tbody', t);
    (ev.items || []).forEach(e => {
      const tr = el('tr');
      tr.innerHTML = `<td>${esc(e.object_type)}</td><td>${esc(e.object_id)}</td><td>${esc(e.action)}</td><td>${esc(e.from_status || '')}${e.from_status ? ' → ' : ''}${esc(e.to_status || '')}</td><td>${esc(e.created_at || '')}</td><td>${esc(e.operator_id || '')}</td>`;
      tb.appendChild(tr);
    });
    if (!(ev.items || []).length) tb.innerHTML = '<tr><td colspan="6" class="empty">暂无动态</td></tr>';
    const b2 = el('div', 'card-body'); b2.appendChild(t); evCard.appendChild(b2);
    page.appendChild(evCard);
  };

  // ---------------- 能力目录 ----------------
  ROUTES.capabilities = async function (page) {
    const data = await get('/capabilities');
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>能力目录</h2><div class="desc">能力体系（SC 服务能力 / C 基础能力）及其培养标准版本</div></div>`;
    const addBtn = el('button', 'btn primary', '+ 新建能力');
    addBtn.onclick = () => capabilityForm();
    const exportBtn = el('button', 'btn', '导出 Excel');
    exportBtn.onclick = () => { window.open('/api/import/export/capabilities', '_blank'); };
    const acts = el('div', 'page-actions'); acts.appendChild(addBtn); acts.appendChild(exportBtn);
    head.appendChild(acts);
    page.appendChild(head);

    const card = el('div', 'card');
    const t = el('table', 'tbl');
    t.innerHTML = '<thead><tr><th>编码</th><th>名称</th><th>归口部门</th><th>专业</th><th>状态</th><th>已发布版本</th><th>操作</th></tr></thead><tbody></tbody>';
    const tb = $('tbody', t);
    (data.items || []).forEach(c => {
      const tr = el('tr');
      const published = (c.versions || []).filter(v => v.status === 'published');
      const verStr = published.length ? published.map(v => `${v.grade}(${v.version_no})`).join('、') : '—';
      tr.innerHTML = `
        <td><b>${esc(c.code || c.id)}</b></td>
        <td>${esc(c.name)}</td><td>${esc(c.department || '')}</td><td>${esc(c.specialty || '')}</td>
        <td>${tStatusSafe(STATUS.ver, c.status)}</td><td>${esc(verStr)}</td><td></td>`;
      const act = $('td:last-child', tr);
      const btn = el('button', 'btn sm', '详情/版本');
      btn.onclick = () => capabilityDetail(c.id || c.code);
      act.appendChild(btn);
      tb.appendChild(tr);
    });
    if (!(data.items || []).length) tb.innerHTML = '<tr><td colspan="7" class="empty">暂无能力</td></tr>';
    card.appendChild(t);
    page.appendChild(card);
  };

  async function capabilityDetail(id) {
    const c = await get(`/capabilities/${id}`);
    const body = el('div');
    const dl = el('div', 'detail-list');
    dl.innerHTML = `
      <div class="dl"><span class="k">编码</span><span class="v">${esc(c.code || c.id)}</span></div>
      <div class="dl"><span class="k">名称</span><span class="v">${esc(c.name)}</span></div>
      <div class="dl"><span class="k">归口部门</span><span class="v">${esc(c.department || '')}</span></div>
      <div class="dl"><span class="k">专业</span><span class="v">${esc(c.specialty || '')}</span></div>
      <div class="dl"><span class="k">业务场景</span><span class="v">${esc(c.business_scenario || '')}</span></div>
      <div class="dl"><span class="k">适用岗位</span><span class="v">${esc(c.apply_positions || '')}</span></div>`;
    body.appendChild(dl);
    body.appendChild(el('div', 'card-head', '标准版本（培养考核依据）'));
    const t = el('table', 'tbl');
    t.innerHTML = '<thead><tr><th>版本</th><th>等级</th><th>状态</th><th>标准</th><th>有效年</th><th>操作</th></tr></thead><tbody></tbody>';
    const tb = $('tbody', t);
    (c.versions || []).forEach(v => {
      const tr = el('tr');
      tr.innerHTML = `<td>${esc(v.version_no)}</td><td>${esc(v.grade)} ${esc(v.grade_name || '')}</td>
        <td>${tStatusSafe(STATUS.ver, v.status)}</td><td style="max-width:260px">${esc(v.standard || '')}</td><td>${v.valid_years ?? '—'}</td><td></td>`;
      const actCell = $('td:last-child', tr);
      // 版本流转按钮
      if (v.status === 'draft') {
        const b1 = el('button', 'btn sm', '提交审核'); b1.onclick = async () => { try { await post(`/capabilities/versions/${v.id}/transition`, { to: 'auditing' }); toast('已提交审核'); openModal.c = null; capabilityDetail(id); } catch (e) { toast(e.message, 'err'); } }; actCell.appendChild(b1);
      } else if (v.status === 'auditing') {
        const b1 = el('button', 'btn sm success', '发布'); b1.onclick = async () => { try { await post(`/capabilities/versions/${v.id}/transition`, { to: 'published' }); toast('已发布'); capabilityDetail(id); } catch (e) { toast(e.message, 'err'); } }; actCell.appendChild(b1);
        const b2 = el('button', 'btn sm warn', '退回草稿'); b2.onclick = async () => { try { await post(`/capabilities/versions/${v.id}/transition`, { to: 'draft' }); toast('已退回'); capabilityDetail(id); } catch (e) { toast(e.message, 'err'); } }; actCell.appendChild(b2);
        const b3 = el('button', 'btn sm', '审批流'); b3.onclick = () => versionApprovalModal(id, v); actCell.appendChild(b3);
      }
      const edit = el('button', 'btn sm', '新增修订版'); edit.onclick = () => versionForm(id, v.grade); actCell.appendChild(edit);
      tb.appendChild(tr);
    });
    body.appendChild(t);
    openModal({ title: `能力详情 · ${c.name}`, body, width: 'lg' });
  }

  function capabilityForm() {
    const body = el('div', 'form-grid');
    body.innerHTML = `
      <div class="form-item"><label class="req">名称</label><input id="capName" placeholder="如：客户需求调研引导"></div>
      <div class="form-item"><label>归口部门</label><input id="capDept" placeholder="如：业务一部"></div>
      <div class="form-item"><label>专业</label><input id="capSpec" placeholder="如：售前咨询"></div>
      <div class="form-item"><label>业务场景</label><input id="capScene" placeholder="独立完成…"></div>
      <div class="form-item"><label>适用岗位</label><input id="capPos" placeholder="如：售前顾问"></div>
      <div class="form-item" style="grid-column:span 2"><label>编码（自动生成）</label><input disabled value="系统自动分配"></div>`;
    const footer = [];
    const cancel = el('button', 'btn', '取消'); cancel.onclick = closeModal; footer.push(cancel);
    const save = el('button', 'btn primary', '创建');
    save.onclick = async () => {
      try {
        const payload = {
          name: $('#capName').value.trim(), department: $('#capDept').value.trim(),
          specialty: $('#capSpec').value.trim(), businessScenario: $('#capScene').value.trim(),
          applyPositions: $('#capPos').value.trim(),
        };
        if (!payload.name) throw new Error('请输入能力名称');
        await post('/capabilities', payload);
        toast('已创建，请到详情添加标准版本'); closeModal(); nav('capabilities');
      } catch (e) { toast(e.message, 'err'); }
    };
    footer.push(save);
    openModal({ title: '新建能力', body, footer });
  }

  function versionForm(capId, grade) {
    const body = el('div', 'form-grid');
    body.innerHTML = `
      <div class="form-item"><label class="req">等级</label><input id="vGrade" value="${esc(grade || 'L1')}" placeholder="L1"></div>
      <div class="form-item"><label>等级名称</label><input id="vGradeName" placeholder="如：初级"></div>
      <div class="form-item" style="grid-column:span 2"><label class="req">培养标准</label><textarea id="vStandard" placeholder="达到该等级应具备的标准要求…"></textarea></div>
      <div class="form-item" style="grid-column:span 2"><label class="req">考核任务</label><textarea id="vTask" placeholder="实操/答辩考核任务内容…"></textarea></div>
      <div class="form-item" style="grid-column:span 2"><label class="req">否决项（一票否决）</label><textarea id="vVeto" placeholder="关键否决项，如：安全责任事故、关键签署遗漏…"></textarea></div>
      <div class="form-item" style="grid-column:span 2"><label class="req">证据要求</label><textarea id="vEvid" placeholder="归档证据：项目成果、评价表、实操记录…"></textarea></div>
      <div class="form-item"><label>有效年限</label><input id="vYears" type="number" value="2"></div>
      <div class="form-item"><label>前置条件</label><input id="vPre" placeholder="如：完成 L1 认定"></div>
      <div class="form-item" style="grid-column:span 2"><label>岗位许可/适用说明</label><input id="vJob" placeholder="适用岗位许可说明…"></div>`;
    const footer = [];
    const cancel = el('button', 'btn', '取消'); cancel.onclick = closeModal; footer.push(cancel);
    const save = el('button', 'btn primary', '保存（草稿）');
    save.onclick = async () => {
      try {
        const payload = {
          versionNo: `V${new Date().getFullYear()}-${Date.now() % 1000}`,
          grade: $('#vGrade').value.trim(), gradeName: $('#vGradeName').value.trim(),
          standard: $('#vStandard').value.trim(), assessmentTask: $('#vTask').value.trim(),
          vetoItems: $('#vVeto').value.trim(), evidenceRequirements: $('#vEvid').value.trim(),
          validYears: Number($('#vYears').value || 2), prereq: $('#vPre').value.trim(), jobPermit: $('#vJob').value.trim(),
        };
        if (!payload.grade) throw new Error('请输入等级');
        await post(`/capabilities/${capId}/versions`, payload);
        toast('版本已创建（草稿）'); closeModal(); capabilityDetail(capId);
      } catch (e) { toast(e.message, 'err'); }
    };
    footer.push(save);
    openModal({ title: '新增能力标准版本', body, footer, width: 'lg' });
  }

  // 占位（后由各模块填充）
  // ---------------- 独立考核 ----------------
  ROUTES.assessments = async function (page) {
    const [data, emps] = await Promise.all([get('/assessments'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>独立考核</h2><div class="desc">独立考核人评审（回避校验 + 一票否决 + 总分判定 + 复核）</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>考核单</th><th>学员</th><th>能力</th><th>等级</th><th>考核人</th><th>状态</th><th>结果</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    (data.items || []).forEach(a => {
      const tr = el('tr');
      tr.innerHTML = `<td><b>${esc(a.id)}</b></td><td>${esc(a.employee_name || a.employee_id)}</td>
        <td>${esc(a.cap_name || a.capability_id)}</td><td>${esc(a.grade)}</td><td>${esc(a.assessor_name || a.assessor_id)}</td>
        <td>${tStatusSafe(STATUS.assessment, a.status)}</td><td>${a.passed == null ? '—' : (a.passed ? '<span class="badge green">达标</span>' : '<span class="badge red">不达标</span>')}</td><td></td>`;
      const act = $('td:last-child', tr);
      const btn = el('button', 'btn sm', '评分/详情');
      btn.onclick = () => {
        const refresh = () => {
          const d = openModal({ title: `考核单 · ${a.id}`, body: assessmentForm(a, refresh), footer: [], width: 'lg' });
          if (a.status === 'draft') d.modal.querySelector('.m-foot').appendChild(assessmentSubmitBtn(a));
        };
        const d = openModal({ title: `考核单 · ${a.id}`, body: assessmentForm(a, refresh), footer: [], width: 'lg' });
        if (a.status === 'draft') d.modal.querySelector('.m-foot').appendChild(assessmentSubmitBtn(a));
      };
      act.appendChild(btn);
      tb.appendChild(tr);
    });
    if (!(data.items || []).length) tb.innerHTML = '<tr><td colspan="8" class="empty">暂无考核单</td></tr>';
    card.appendChild(t);
    page.appendChild(card);

    // 发起新考核
    const createCard = el('div', 'card');
    createCard.innerHTML = '<div class="card-head">发起独立考核（针对待考核任务）</div>';
    const cb = el('div', 'card-body');
    const [asg, ments] = await Promise.all([get('/assignments?status=ready_to_assess'), get('/mentors')]);
    cb.innerHTML = `
      <div class="form-grid">
        <div class="form-item"><label>培养任务（待考核）</label>
          <select id="asTask">${(asg.items || []).map(x => `<option value="${esc(x.id)}">${esc(x.id)} · ${esc(x.learner_name || '')} · ${esc(x.cap_name || '')}</option>`).join('')}</select></div>
        <div class="form-item"><label>考核人（须非主导师）</label>
          <select id="asAssessor">${(ments.items || []).map(m => `<option value="${esc(m.employee_id)}">${esc(m.employee_name || m.employee_id)}</option>`).join('')}</select></div>
      </div>`;
    const go = el('button', 'btn primary', '创建考核单'); go.style.marginTop = '12px';
    go.onclick = async () => {
      try {
        if (!$('#asTask').value) throw new Error('无待考核任务，请先在培养任务中推进');
        await post('/assessments', { type: 'assignment', assignmentId: $('#asTask').value, assessorId: $('#asAssessor').value });
        toast('考核单已创建'); nav('assessments');
      } catch (e) { toast(e.message, 'err'); }
    };
    cb.appendChild(go);
    createCard.appendChild(cb);
    page.appendChild(createCard);
  };

  function assessmentForm(a, refresh) {
    const body = el('div');
    const dl = el('div', 'detail-list');
    dl.innerHTML = `
      <div class="dl"><span class="k">考核单</span><span class="v">${esc(a.id)}</span></div>
      <div class="dl"><span class="k">学员</span><span class="v">${esc(a.employee_name || a.employee_id)}</span></div>
      <div class="dl"><span class="k">能力</span><span class="v">${esc(a.cap_name || '')} → ${esc(a.grade)}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(STATUS.assessment, a.status)}</span></div>
      <div class="dl"><span class="k">考核人</span><span class="v">${esc(a.assessor_name || a.assessor_id)}</span></div>
      ${a.total_score != null ? `<div class="dl"><span class="k">总分</span><span class="v">${a.total_score} / ${a.max_total || '—'}</span></div>` : ''}`;
    body.appendChild(dl);
    if (a.status === 'draft') {
      body.appendChild(el('div', 'card-head', '评分录入（否决项计分=0 触发一票否决）'));
      const t = el('table', 'tbl');
      t.innerHTML = `<thead><tr><th>维度</th><th>得分</th><th>满分</th><th>是否否决项</th></tr></thead><tbody id="scoreRows"><tr>
        <td><input id="s0name" placeholder="评分维度" style="width:150px;padding:5px"></td>
        <td><input id="s0score" type="number" min="0" placeholder="得分" style="width:80px;padding:5px"></td>
        <td><input id="s0total" type="number" min="0" value="100" style="width:80px;padding:5px"></td>
        <td><select id="s0veto" style="padding:5px"><option value="0">否</option><option value="1">是（否决项）</option></select></td></tr></tbody>`;
      body.appendChild(t);
      const addRow = el('button', 'btn sm', '+ 添加维度');
      addRow.onclick = () => {
        const n = $$('#scoreRows tr').length;
        const tr = el('tr');
        tr.innerHTML = `<td><input id="s${n}name" placeholder="评分维度" style="width:150px;padding:5px"></td>
          <td><input id="s${n}score" type="number" min="0" placeholder="得分" style="width:80px;padding:5px"></td>
          <td><input id="s${n}total" type="number" min="0" value="100" style="width:80px;padding:5px"></td>
          <td><select id="s${n}veto" style="padding:5px"><option value="0">否</option><option value="1">是（否决项）</option></select></td>`;
        $('#scoreRows').appendChild(tr);
      };
      body.appendChild(addRow);
      body.appendChild(el('div', 'card-head', '待复核复核条款（可选）'));
    } else if (a.scores || a.scores_json) {
      let scores;
      try { scores = typeof (a.scores || a.scores_json) === 'string' ? JSON.parse(a.scores || a.scores_json) : (a.scores || a.scores_json); } catch { scores = []; }
      const t = el('table', 'tbl');
      t.innerHTML = `<thead><tr><th>维度</th><th>得分</th><th>满分</th><th>否决项</th></tr></thead><tbody>${(scores || []).map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.score)}</td><td>${esc(s.total)}</td><td>${s.veto ? '<span class="badge red">是</span>' : '—'}</td></tr>`).join('')}</tbody>`;
      body.appendChild(t);
    }
    body.dataset.asId = a.id;
    // 考核复核审批面板（评审后复核流转）
    const flowHost = el('div'); flowHost.id = 'flowHost';
    body.appendChild(flowHost);
    renderApprovalFlow(flowHost, { objectType: 'assessment', objectId: a.id, title: '考核复核审批', _refresh: refresh });
    return body;
  }

  function assessmentSubmitBtn(a) {
    const b = el('button', 'btn primary', '提交评分');
    b.onclick = async () => {
      try {
        const rows = $$('#scoreRows tr');
        const scores = [];
        rows.forEach(r => {
          const name = $('[id$="name"]', r)?.value?.trim();
          const score = Number($('[id$="score"]', r)?.value);
          const total = Number($('[id$="total"]', r)?.value || 100);
          const veto = $('[id$="veto"]', r)?.value === '1';
          if (name) scores.push({ name, score, total, veto });
        });
        if (!scores.length) throw new Error('至少录入一个评分维度');
        const totalScore = scores.reduce((s, x) => s + x.score, 0);
        const r = await post(`/assessments/${a.id}/submit`, { scores, totalScore });
        toast(`已提交，判定：${r.passed ? '达标' : '不达标'}${r.veto_failed ? '（触发否决）' : ''}`);
        closeModal(); nav('assessments');
      } catch (e) { toast(e.message, 'err'); }
    };
    return b;
  }

  // ---------------- 能力档案 ----------------
  ROUTES.profiles = async function (page) {
    const emps = await get('/employees');
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>能力档案</h2><div class="desc">员工能力档案：点「查看档案」查看该员工全部能力认定记录（来源：独立考核 / 直接认定）</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    card.innerHTML = '<div class="card-head">员工列表</div>';
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>员工</th><th>单位</th><th>岗位</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    (emps.items || []).forEach(e => {
      const tr = el('tr');
      tr.innerHTML = `<td><b>${esc(e.name)}</b><br><small>${esc(e.id)}</small></td><td>${esc(e.org_name || e.org_id || '')}</td><td>${esc(e.position || '')}</td><td></td>`;
      const act = $('td:last-child', tr);
      const btn = el('button', 'btn sm primary', '查看档案');
      btn.onclick = async () => {
        try {
          const r = await get(`/employees/${e.id}/capabilities`);
          renderProfileModal(e, r.items || []);
        } catch (e2) { toast(e2.message, 'err'); }
      };
      act.appendChild(btn);
      tb.appendChild(tr);
    });
    if (!(emps.items || []).length) tb.innerHTML = '<tr><td colspan="4" class="empty">暂无员工</td></tr>';
    card.appendChild(t);
    page.appendChild(card);
  };

  function renderProfileModal(emp, items) {
    const body = el('div');
    const info = el('div', 'detail-list');
    info.innerHTML = `
      <div class="dl"><span class="k">员工</span><span class="v">${esc(emp.name)} (${esc(emp.id)})</span></div>
      <div class="dl"><span class="k">单位</span><span class="v">${esc(emp.org_name || '')}</span></div>
      <div class="dl"><span class="k">岗位</span><span class="v">${esc(emp.position || '')}</span></div>`;
    body.appendChild(info);
    body.appendChild(el('div', 'card-head', `能力档案（${items.length} 条）`));
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>能力</th><th>等级</th><th>版本</th><th>来源</th><th>认定日期</th><th>有效期至</th><th>状态</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    items.forEach(r => {
      const tr = el('tr');
      tr.innerHTML = `<td>${esc(r.cap_name || r.capability_id)}</td><td>${esc(r.grade)}</td><td>${esc(r.version_no || '')}</td>
        <td><span class="tag">${esc(r.source || '')}</span></td><td>${fmtDate(r.certified_at)}</td><td>${fmtDate(r.valid_until)}</td>
        <td>${tStatusSafe(STATUS.ec, r.status)}</td>`;
      tb.appendChild(tr);
    });
    if (!items.length) tb.innerHTML = '<tr><td colspan="7" class="empty">该员工暂无能力认定记录</td></tr>';
    body.appendChild(t);
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `能力档案 · ${emp.name}`, body, footer, width: 'lg' });
  }

  // ---------------- 统计看板 ----------------
  ROUTES.report = async function (page) {
    const dash = await get('/dashboard');
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>统计看板</h2><div class="desc">${dash.org?.title || '全公司'} · 六问题读数与状态分布</div></div>`;
    page.appendChild(head);

    const qa = el('div', 'qa-grid');
    Object.values(dash.six_questions || {}).forEach(q => {
      const c = el('div', 'qa-card');
      c.innerHTML = `<div class="q">${esc(q.label)}</div><div class="a">${esc(q.total != null ? q.total : (q.verified ?? q.passed ?? 0))}</div>`;
      if (q.published != null) c.innerHTML += `<div class="bar"><i style="width:${Math.min(100, Math.round(q.published / Math.max(1, q.total) * 100))}%"></i></div>`;
      qa.appendChild(c);
    });
    page.appendChild(qa);

    // 状态分布
    const bks = dash.breakdowns || {};
    const statusZh = {
      ...Object.fromEntries(Object.entries(STATUS.demand).map(([k, v]) => [k, v[0]])),
      ...Object.fromEntries(Object.entries(STATUS.task).map(([k, v]) => [k, v[0]])),
      ...Object.fromEntries(Object.entries(STATUS.ver).map(([k, v]) => [k, v[0]])),
      ...Object.fromEntries(Object.entries(STATUS.ec).map(([k, v]) => [k, v[0]])),
    };
    const mkCard = (title, arr) => {
      const card = el('div', 'card');
      card.innerHTML = `<div class="card-head">${title}</div><div class="card-body">`;
      const body = $('.card-body', card);
      (arr || []).forEach(x => {
        const lrow = el('div', '', `${statusZh[x.status] || statusZh[x.capability_id] || esc(x.status)} <b>${x.c}</b>`);
        lrow.style.margin = '6px 0 2px'; body.appendChild(lrow);
        const bar = el('div', 'bar'); bar.innerHTML = '<i></i>';
        const ratio = totalPct(x.c, arr);
        bar.firstChild.style.width = ratio + '%';
        body.appendChild(bar);
      });
      if (!(arr || []).length) body.innerHTML = '<div class="empty-state">暂无数据</div>';
      return card;
    };
    const totalPct = (c, arr) => {
      const tot = (arr || []).reduce((s, x) => s + x.c, 0);
      return tot ? Math.round(c / tot * 100) : 0;
    };
    const grid = el('div', 'qa-grid');
    grid.appendChild(mkCard('需求状态分布', bks.demand_by_status));
    grid.appendChild(mkCard('培养任务状态分布', bks.task_by_status));
    grid.appendChild(mkCard('能力状态分布', bks.capability_by_status));
    grid.appendChild(mkCard('档案认定分布', bks.ec_by_status));
    page.appendChild(grid);
  };

  // ============ 三期：知识成果 ============
  const KNOW_STATUS = {
    draft: ['草稿', 'gray'], prof_review: ['专业审核中', 'amber'], trial: ['试用中', 'cyan'],
    published: ['已发布', 'green'], revised: ['修订中', 'blue'], disabled: ['已停用', 'gray'],
  };
  ROUTES.knowledge = async function (page) {
    const [data, caps] = await Promise.all([get('/knowledge'), get('/capabilities')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>知识成果</h2><div class="desc">把专家经验沉淀为可复用的成果单元（指导书/检查表/课件/案例），评审发布后可被培养任务引用</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<span>状态：</span><select id="knFilter"><option value="">全部</option>
      ${Object.entries(KNOW_STATUS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}
      </select><button class="btn sm primary" id="knNew" style="margin-left:auto">+ 新建成果</button>`;
    card.appendChild(bar);

    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>编码</th><th>标题</th><th>类型</th><th>关联能力</th><th>作者</th><th>状态</th><th>版本</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    card.appendChild(t);
    page.appendChild(card);

    const renderRows = () => {
      tb.innerHTML = '';
      const f = $('#knFilter').value;
      const rows = (data.items || []).filter(x => !f || x.status === f);
      rows.forEach(k => {
        const tr = el('tr');
        const kindZh = { guide: '指导书', checklist: '检查表', course: '课件', case: '案例', ppt: '课件', tool: '工具' }[k.kind] || k.kind;
        tr.innerHTML = `<td><b>${esc(k.id)}</b></td><td>${esc(k.title)}</td><td>${esc(kindZh)}</td>
          <td>${esc(k.cap_name || '—')}</td><td>${esc(k.author_name || '—')}</td>
          <td>${tStatusSafe(KNOW_STATUS, k.status)}</td><td>${esc(k.version_no || 'V1')}</td><td></td>`;
        const act = $('td:last-child', tr);
        const btn = el('button', 'btn sm', '详情/推进');
        btn.onclick = () => knDetail(k.id);
        act.appendChild(btn);
        tb.appendChild(tr);
      });
      if (!rows.length) tb.innerHTML = '<tr><td colspan="8" class="empty">暂无知识成果</td></tr>';
    };
    $('#knFilter').onchange = renderRows;
    renderRows();
    $('#knNew').onclick = () => knCreate(caps.items || []);
  };

  async function knCreate(caps) {
    const body = el('div');
    body.innerHTML = `
      <div class="form-grid">
        <label>标题<input id="knTitle" placeholder="如：招标文件解读指导书（L2）"></label>
        <label>类型<select id="knKind">
          <option value="guide">指导书</option><option value="checklist">检查表</option>
          <option value="course">课件</option><option value="case">案例</option><option value="tool">工具</option>
        </select></label>
        <label>关联能力<select id="knCap"><option value="">—</option>
          ${(caps || []).map(c => `<option value="${esc(c.id)}">${esc(c.code)} ${esc(c.name)}</option>`).join('')}
        </select></label>
        <label>适用等级<input id="knGrade" placeholder="如 L2"></label>
        <label>适用范围<input id="knScope" placeholder="如：项目交付条线"></label>
        <label style="grid-column:1/-1">摘要<textarea id="knSummary" rows="2" placeholder="内容要点、适用范围说明"></textarea></label>
      </div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '创建草稿'); b.onclick = async () => {
        try {
          const r = await post('/knowledge', {
            title: $('#knTitle').value.trim(), kind: $('#knKind').value,
            capabilityId: $('#knCap').value || null, grade: $('#knGrade').value.trim(),
            scope: $('#knScope').value.trim(), summary: $('#knSummary').value.trim(),
            fileName: '', versionNo: 'V1',
          });
          toast(`成果 ${r.id} 已创建（草稿）`); closeModal(); nav('knowledge');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: '新建知识成果', body, footer });
  }

  async function knDetail(id) {
    const [data] = await Promise.all([get('/knowledge')]);
    const k = (data.items || []).find(x => x.id === id);
    if (!k) return;
    closeModal();
    const body = el('div');
    const dl = el('div', 'detail-list');
    const kindZh = { guide: '指导书', checklist: '检查表', course: '课件', case: '案例', ppt: '课件', tool: '工具' }[k.kind] || k.kind;
    dl.innerHTML = `
      <div class="dl"><span class="k">成果</span><span class="v">${esc(k.id)} ${esc(k.title)}</span></div>
      <div class="dl"><span class="k">类型</span><span class="v">${esc(kindZh)} · 版本 ${esc(k.version_no || 'V1')}</span></div>
      <div class="dl"><span class="k">关联能力</span><span class="v">${esc(k.cap_name || '—')}${k.grade ? ' → ' + esc(k.grade) : ''}</span></div>
      <div class="dl"><span class="k">作者</span><span class="v">${esc(k.author_name || '—')}</span></div>
      <div class="dl"><span class="k">审核</span><span class="v">${esc(k.reviewer_name || '—')}</span></div>
      <div class="dl"><span class="k">范围</span><span class="v">${esc(k.scope || '—')}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(KNOW_STATUS, k.status)}</span></div>
      ${k.summary ? `<div class="dl"><span class="k">摘要</span><span class="v">${esc(k.summary)}</span></div>` : ''}`;
    body.appendChild(dl);

    // 操作按钮组：按状态机推进
    const ops = [];
    if (k.status === 'draft') { ops.push(['送专业审核', 'prof_review', 'primary']); }
    if (k.status === 'prof_review') {
      ops.push(['审核通过→试用', 'review-ok', 'success']); ops.push(['退回修改', 'review-no', '']);
    }
    if (k.status === 'trial') { ops.push(['发布', 'published', 'primary']); ops.push(['退回审核', 'prof_review', '']); }
    if (k.status === 'published' || k.status === 'revised') { ops.push(['停用', 'disabled', '']); }
    if (k.status === 'disabled') { ops.push(['重新发布', 'published', 'primary']); }

    if (ops.length) {
      const foot = el('div', 'detail-list');
      foot.innerHTML = '<div class="dl"><span class="k">状态推进</span><span class="v"></span></div>';
      const act = $('.v', foot);
      const frag = el('div');
      ops.forEach(([label, to, cls]) => {
        const b = el('button', `btn sm ${cls}`, label);
        b.style.marginRight = '8px';
        b.onclick = async () => {
          try {
            if (to === 'review-ok') await post(`/knowledge/${id}/review`, { approved: true, note: '专业审核通过' });
            else if (to === 'review-no') await post(`/knowledge/${id}/review`, { approved: false, note: '退回修改' });
            else await post(`/knowledge/${id}/transition`, { to, reason: label });
            toast('已推进'); closeModal(); nav('knowledge');
          } catch (e) { toast(e.message, 'err'); }
        };
        frag.appendChild(b);
      });
      act.appendChild(frag);
      body.appendChild(foot);
    }
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `知识成果 · ${k.id}`, body, footer, width: 'lg' });
  }

  // ============ 三期：应用复评 ============
  const AR_STATUS = {
    pending: ['待审核', 'amber'], confirmed: ['已验证', 'green'], extension: ['已延期', 'blue'], reassess: ['重新考核', 'red'],
  };
  ROUTES.applications = async function (page) {
    const [data, emps] = await Promise.all([get('/applications'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>应用复评</h2><div class="desc">培养考核通过后，在真实岗位/项目中独立应用 → 证据提交 → 复评确认，才算完成全过程闭环</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<span>状态：</span><select id="arFilter"><option value="">全部</option>
      ${Object.entries(AR_STATUS).map(([k2, v]) => `<option value="${k2}">${v[0]}</option>`).join('')}
      </select><button class="btn sm primary" id="arNew" style="margin-left:auto">+ 登记应用验证</button>`;
    card.appendChild(bar);
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>复评号</th><th>员工</th><th>能力</th><th>等级</th><th>应用项目</th><th>证据</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    card.appendChild(t);
    page.appendChild(card);

    const renderRows = () => {
      tb.innerHTML = '';
      const f = $('#arFilter').value;
      const rows = (data.items || []).filter(x => !f || x.status === f);
      rows.forEach(a => {
        const tr = el('tr');
        tr.innerHTML = `<td><b>${esc(a.id)}</b></td><td>${esc(a.employee_name || '')}</td>
          <td>${esc(a.cap_name || '')}</td><td>${esc(a.grade)}</td><td>${esc(a.project || '—')}</td>
          <td>${esc(a.evidence_count || 0)} 份</td><td>${tStatusSafe(AR_STATUS, a.status)}</td><td></td>`;
        const act = $('td:last-child', tr);
        const btn = el('button', 'btn sm', '详情/审核');
        btn.onclick = () => arDetail(a.id);
        act.appendChild(btn);
        tb.appendChild(tr);
      });
      if (!rows.length) tb.innerHTML = '<tr><td colspan="8" class="empty">暂无应用复评记录</td></tr>';
    };
    $('#arFilter').onchange = renderRows;
    renderRows();
    $('#arNew').onclick = () => arCreate(emps.items || []);
  };

  async function arCreate(emps) {
    const body = el('div');
    body.innerHTML = `
      <div class="form-grid">
        <label>员工<select id="arEmp"><option value="">—</option>
          ${(emps || []).map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('')}
        </select></label>
        <label>能力编码<input id="arCap" placeholder="如 C01 或 SC-07"></label>
        <label>等级<input id="arGrade" placeholder="如 L2"></label>
        <label style="grid-column:1/-1">应用项目<input id="arProject" placeholder="如：某市政务云项目（实际独立履职）"></label>
        <label style="grid-column:1/-1">独立作业证据<textarea id="arEvidence" rows="2" placeholder="项目中的具体成果/记录，评审可验证"></textarea></label>
      </div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '提交验证'); b.onclick = async () => {
        try {
          const r = await post('/applications', {
            employeeId: $('#arEmp').value, capabilityId: $('#arCap').value.trim(),
            grade: $('#arGrade').value.trim(), project: $('#arProject').value.trim(),
            evidenceDesc: $('#arEvidence').value.trim(), decision: 'pending',
          });
          toast(`复评 ${r.id} 已提交`); closeModal(); nav('applications');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: '登记应用验证（提交复评）', body, footer });
  }

  async function arDetail(id) {
    const data = await get('/applications');
    const a = (data.items || []).find(x => x.id === id);
    if (!a) return;
    closeModal();
    const body = el('div');
    const dl = el('div', 'detail-list');
    dl.innerHTML = `
      <div class="dl"><span class="k">复评号</span><span class="v">${esc(a.id)}</span></div>
      <div class="dl"><span class="k">员工</span><span class="v">${esc(a.employee_name || '')}</span></div>
      <div class="dl"><span class="k">能力</span><span class="v">${esc(a.cap_name || '')} → ${esc(a.grade)}（版本 ${esc(a.version_no || '—')}）</span></div>
      <div class="dl"><span class="k">应用项目</span><span class="v">${esc(a.project || '—')}</span></div>
      <div class="dl"><span class="k">独立作业证据</span><span class="v">${esc(a.evidence_desc || '—')}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(AR_STATUS, a.status)}</span></div>`;
    body.appendChild(dl);

    if (a.status === 'pending') {
      const foot = el('div', 'detail-list');
      foot.innerHTML = '<div class="dl"><span class="k">复评决策</span><span class="v"></span></div>';
      const act = $('.v', foot);
      const frag = el('div');
      const opts = [['confirmed', '验证通过', 'success'], ['extension', '延期验证', 'blue'], ['reassess', '重新考核', 'red']];
      opts.forEach(([d, label, cls]) => {
        const b = el('button', `btn sm ${cls}`, label);
        b.style.marginRight = '8px';
        b.onclick = async () => {
          try {
            await post(`/applications/${id}/review`, { decision: d, note: label });
            toast('复评已处理'); closeModal(); nav('applications');
          } catch (e) { toast(e.message, 'err'); }
        };
        frag.appendChild(b);
      });
      act.appendChild(frag);
      body.appendChild(foot);
    }
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `应用复评 · ${a.id}`, body, footer, width: 'lg' });
  }

  // ============ 三期：激励预算 ============
  const INC_STATUS = {
    pending: ['待测算', 'gray'], estimated: ['已测算', 'amber'], sent: ['已送审', 'blue'],
    approved: ['已批准', 'green'], rejected: ['已驳回', 'red'], paid: ['已发放', 'cyan'], reversed: ['已冲正', 'gray'],
  };
  const POL_STATUS = { draft: ['草稿', 'gray'], published: ['已生效', 'green'], disabled: ['已停用', 'gray'] };
  ROUTES.incentives = async function (page) {
    const [claims, policies] = await Promise.all([get('/incentives/claims'), get('/incentives/policies')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>激励预算</h2><div class="desc">培养/带教/应用/成果贡献激励：政策 → 测算 → 审核 → 发放 → 冲正，同一来源不重复支付</div></div>`;
    page.appendChild(head);

    // 政策卡
    const pc = el('div', 'card');
    pc.innerHTML = '<div class="card-head">激励政策</div>';
    const pt = el('table', 'tbl');
    pt.innerHTML = `<thead><tr><th>编码</th><th>名称</th><th>类型</th><th>标准额</th><th>预算</th><th>有效起止</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody>`;
    const ptb = $('tbody', pt);
    (policies.items || []).forEach(p => {
      const tr = el('tr');
      const typeZh = { grant: '培养激励', mentor: '导师带教', apply: '应用贡献', knowledge: '成果贡献' }[p.type] || p.type;
      tr.innerHTML = `<td><b>${esc(p.code)}</b></td><td>${esc(p.name)}</td><td>${esc(typeZh)}</td>
        <td>${p.amount} ${esc(p.unit)}</td><td>${p.budget} 元</td>
        <td>${fmtDate(p.effective_from)} ~ ${fmtDate(p.effective_to)}</td>
        <td>${tStatusSafe(POL_STATUS, p.status)}</td><td></td>`;
      const act = $('td:last-child', tr);
      if (p.status === 'draft') {
        const b = el('button', 'btn sm', '发布');
        b.onclick = async () => { try { await post(`/incentives/policies/${p.id}/transition`, { to: 'published' }); toast('政策已生效'); nav('incentives'); } catch (e) { toast(e.message, 'err'); } };
        act.appendChild(b);
      } else if (p.status === 'published') {
        const b = el('button', 'btn sm', '停用');
        b.onclick = async () => { try { await post(`/incentives/policies/${p.id}/transition`, { to: 'disabled' }); toast('政策已停用'); nav('incentives'); } catch (e) { toast(e.message, 'err'); } };
        act.appendChild(b);
      }
      ptb.appendChild(tr);
    });
    if (!(policies.items || []).length) ptb.innerHTML = '<tr><td colspan="8" class="empty">暂无激励政策</td></tr>';
    pc.appendChild(pt);
    page.appendChild(pc);

    // 激励单
    const cc = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<span>状态：</span><select id="incFilter"><option value="">全部</option>
      ${Object.entries(INC_STATUS).map(([k2, v]) => `<option value="${k2}">${v[0]}</option>`).join('')}
      </select><button class="btn sm primary" id="incEst" style="margin-left:auto">+ 测算激励</button>`;
    cc.appendChild(bar);
    const ct = el('table', 'tbl');
    ct.innerHTML = `<thead><tr><th>激励号</th><th>员工</th><th>政策</th><th>来源</th><th>金额</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody>`;
    const ctb = $('tbody', ct);
    cc.appendChild(ct);
    page.appendChild(cc);

    const renderRows = () => {
      ctb.innerHTML = '';
      const f = $('#incFilter').value;
      const rows = (claims.items || []).filter(x => !f || x.status === f);
      const srcZh = { assessment: '考核通过', app_review: '应用复评', knowledge: '知识成果', mentor: '导师带教' };
      rows.forEach(c => {
        const tr = el('tr');
        tr.innerHTML = `<td><b>${esc(c.id)}</b></td><td>${esc(c.employee_name || '')}</td>
          <td>${esc(c.policy_name || c.policy_code || '')}</td>
          <td>${esc(srcZh[c.source_type] || c.source_type)}</td>
          <td><b>${c.amount}</b> 元</td><td>${tStatusSafe(INC_STATUS, c.status)}</td><td></td>`;
        const act = $('td:last-child', tr);
        const btn = el('button', 'btn sm', '详情/推进');
        btn.onclick = () => incDetail(c.id);
        act.appendChild(btn);
        ctb.appendChild(tr);
      });
      if (!rows.length) ctb.innerHTML = '<tr><td colspan="7" class="empty">暂无激励记录</td></tr>';
    };
    $('#incFilter').onchange = renderRows;
    renderRows();
    $('#incEst').onclick = () => incEstimate(policies.items || []);
  };

  async function incEstimate(policies) {
    const active = (policies || []).filter(p => p.status === 'published');
    const body = el('div');
    body.innerHTML = `
      <div class="form-grid">
        <label>政策<select id="incPol">${active.map(p => `<option value="${p.id}">${esc(p.name)}（${p.amount} 元）</option>`).join('')}</select></label>
        <label>员工 ID<input id="incEmp" placeholder="如 E0101"></label>
        <label>来源类型<select id="incSrc"><option value="assessment">考核通过</option><option value="app_review">应用复评</option><option value="knowledge">知识成果</option><option value="mentor">导师带教</option></select></label>
        <label>来源对象 ID<input id="incSrcId" placeholder="如 AS2026-1126-781 / KN01"></label>
      </div>
      <div class="hint" style="margin-top:8px">同一来源（来源类型+来源对象）重复提交不会产生第二条激励，返回既有记录。</div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '测算'); b.onclick = async () => {
        try {
          const r = await post('/incentives/claims/estimate', {
            policyId: Number($('#incPol').value), employeeId: $('#incEmp').value.trim(),
            sourceType: $('#incSrc').value, sourceId: $('#incSrcId').value.trim(),
          });
          toast(r.duplicate ? `已有记录 ${r.id}，未重复生成` : `激励 ${r.id} 已测算（${r.amount} 元）`);
          closeModal(); nav('incentives');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: '测算激励', body, footer });
  }

  async function incDetail(id) {
    const [claims] = await Promise.all([get('/incentives/claims')]);
    const c = (claims.items || []).find(x => x.id === id);
    if (!c) return;
    closeModal();
    const body = el('div');
    const dl = el('div', 'detail-list');
    const srcZh = { assessment: '考核通过', app_review: '应用复评', knowledge: '知识成果', mentor: '导师带教' };
    dl.innerHTML = `
      <div class="dl"><span class="k">激励号</span><span class="v">${esc(c.id)}</span></div>
      <div class="dl"><span class="k">员工</span><span class="v">${esc(c.employee_name || '')}</span></div>
      <div class="dl"><span class="k">政策</span><span class="v">${esc(c.policy_name || '')}（${esc(c.policy_code || '')}）</span></div>
      <div class="dl"><span class="k">来源</span><span class="v">${esc(srcZh[c.source_type] || c.source_type)} · ${esc(c.source_id || '—')}</span></div>
      <div class="dl"><span class="k">测算金额</span><span class="v"><b>${c.amount}</b> 元</span></div>
      <div class="dl"><span class="k">测算依据</span><span class="v">${esc(c.calc_detail || '—')}</span></div>
      <div class="dl"><span class="k">状态</span><span class="v">${tStatusSafe(INC_STATUS, c.status)}</span></div>
      ${c.payment_batch ? `<div class="dl"><span class="k">发放批次</span><span class="v">${esc(c.payment_batch)}</span></div>` : ''}
      ${c.external_ref ? `<div class="dl"><span class="k">外部回单</span><span class="v">${esc(c.external_ref)}</span></div>` : ''}`;
    body.appendChild(dl);

    const ops = [];
    if (c.status === 'estimated') ops.push(['送审', 'send', 'primary']);
    if (c.status === 'sent') { ops.push(['批准', 'approve', 'success']); ops.push(['驳回', 'reject', 'red']); }
    if (c.status === 'approved') ops.push(['登记发放', 'paid', 'primary']);
    if (c.status === 'paid') ops.push(['冲正', 'reverse', 'red']);

    if (ops.length) {
      const foot = el('div', 'detail-list');
      foot.innerHTML = '<div class="dl"><span class="k">推进</span><span class="v"></span></div>';
      const frag = el('div');
      ops.forEach(([label, action, cls]) => {
        const b = el('button', `btn sm ${cls}`, label);
        b.style.marginRight = '8px';
        b.onclick = async () => {
          try {
            if (action === 'send') await post(`/incentives/claims/${id}/send`, {});
            else if (action === 'approve') await post(`/incentives/claims/${id}/review`, { approved: true, note: '审核通过' });
            else if (action === 'reject') await post(`/incentives/claims/${id}/review`, { approved: false, note: '驳回' });
            else if (action === 'paid') {
              const batch = prompt('发放批次（如 2026-12-A1）：');
              if (batch) await post(`/incentives/claims/${id}/paid`, { batch, externalRef: prompt('外部回执单号（可留空）：') || '' });
            } else if (action === 'reverse') {
              const reason = prompt('冲正原因：');
              if (reason) await post(`/incentives/claims/${id}/reverse`, { reason });
            }
            toast('已推进'); closeModal(); nav('incentives');
          } catch (e) { toast(e.message, 'err'); }
        };
        frag.appendChild(b);
      });
      foot.querySelector('.v') ? null : null;
      $('.v', foot).appendChild(frag);
      body.appendChild(foot);
    }
    const footer = [];
    const close = el('button', 'btn', '关闭'); close.onclick = closeModal; footer.push(close);
    openModal({ title: `激励 · ${c.id}`, body, footer, width: 'lg' });
  }

  // ============ 三期：管理指标 ============
  ROUTES.metrics = async function (page) {
    const [data, dash] = await Promise.all([get('/metrics'), get('/dashboard')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>管理指标</h2><div class="desc">方案 11 管理看板：八项关键指标，评估能力建设与人才培养整体效果</div></div>`;
    page.appendChild(head);

    const grid = el('div', 'metric-grid');
    (data.items || []).forEach(m => {
      const card = el('div', 'metric-card');
      const color = m.value >= 80 ? 'good' : (m.value >= 50 ? 'warn' : 'bad');
      card.innerHTML = `<div class="m-name">${esc(m.name)}</div>
        <div class="m-value ${color}">${m.value}<small>%</small></div>
        <div class="m-desc">${esc(m.desc)}</div>
        <div class="m-num">${m.now} / ${m.base} ${esc(m.unit)}</div>`;
      grid.appendChild(card);
    });
    page.appendChild(grid);

    // 六问题补充读数
    const six = dash.six_questions || {};
    const card = el('div', 'card');
    card.innerHTML = '<div class="card-head">六问题读数（附表）</div>';
    const bodyWrap = el('div', 'card-body');
    const qgrid = el('div', 'qa-grid');
    Object.values(six).forEach(q => {
      const val = q.total != null ? q.total : (q.verified ?? q.passed ?? 0);
      const c = el('div', 'qa-card');
      c.innerHTML = `<div class="q">${esc(q.label)}</div><div class="a">${esc(val)}</div>`;
      qgrid.appendChild(c);
    });
    bodyWrap.appendChild(qgrid);
    card.appendChild(bodyWrap);
    page.appendChild(card);
  };

  // ============ 系统管理：组织管理 ============
  const ORG_STYLE = { leading: '领导小组', coord: '统筹办', department: '业务部门', branch: '分公司', unit: '单位', support: '职能部门', team: '班组' };
  ROUTES.orgs = async function (page) {
    const [orgList, empList] = await Promise.all([get('/orgs'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>组织管理</h2><div class="desc">维护公司组织架构（领导小组/统筹办/业务部门/分公司/班组），组织变更软删留痕</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<button class="btn sm primary" id="orgNew" style="margin-left:auto">+ 新增组织</button>`;
    card.appendChild(bar);
    const tree = el('div', 'org-tree');
    tree.innerHTML = '';
    const byId = {}; const roots = [];
    (orgList.items || []).forEach(o => { byId[o.id] = { ...o, children: [] }; });
    Object.values(byId).forEach(o => { if (o.parent_id && byId[o.parent_id]) byId[o.parent_id].children.push(o); else roots.push(o); });
    const renderNode = (node, depth) => {
      const row = el('div', 'org-node');
      row.style.paddingLeft = (depth * 22) + 'px';
      const typeZh = ORG_STYLE[node.type] || node.type;
      const badge = node.valid ? '' : '<span class="badge gray">已停用</span>';
      row.innerHTML = `<span class="org-name">${node.valid ? '▾' : '▸'} ${esc(node.name)}</span>
        <span class="badge">${esc(typeZh)}</span> <span class="badge gray">${node.emp_count || 0} 人</span> ${badge}`;
      const acts = el('span', 'org-acts');
      const edit = el('button', 'btn sm', '编辑');
      edit.onclick = () => orgEdit(node.id, orgList.items, byId);
      acts.appendChild(edit);
      if (node.valid) {
        const del = el('button', 'btn sm danger', '停用');
        del.onclick = () => orgDisable(node.id);
        acts.appendChild(del);
      }
      row.appendChild(acts);
      tree.appendChild(row);
      (node.children || []).forEach(c => renderNode(c, depth + 1));
    };
    roots.forEach(r => renderNode(r, 0));
    if (!roots.length) tree.innerHTML = '<div class="empty-state">暂无组织</div>';
    card.appendChild(tree);
    page.appendChild(card);

    $('#orgNew').onclick = () => orgEdit(null, orgList.items, byId);
  };

  async function orgEdit(id, orgs, byId) {
    const org = id ? byId[id] : null;
    const body = el('div');
    const typeOpts = Object.entries(ORG_STYLE).map(([k, v]) => `<option value="${k}" ${org && org.type === k ? 'selected' : ''}>${v}</option>`).join('');
    const parentOpts = (orgs || []).filter(o => o.valid && o.id !== id).map(o =>
      `<option value="${esc(o.id)}" ${org && org.parent_id === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
    body.innerHTML = `
      <div class="form-grid">
        <label>组织名称<input id="orgName" value="${org ? esc(org.name) : ''}" placeholder="如：交付四部"></label>
        <label>组织类型<select id="orgType">${typeOpts}</select></label>
        <label style="grid-column:1/-1">上级组织<select id="orgParent"><option value="">（无，作为根节点）</option>${parentOpts}</select></label>
      </div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', org ? '保存修改' : '创建组织'); b.onclick = async () => {
        const name = $('#orgName').value.trim();
        const type = $('#orgType').value;
        const parentId = $('#orgParent').value || null;
        if (!name) { toast('组织名称不能为空', 'err'); return; }
        try {
          if (org) await put(`/orgs/${org.id}`, { name, type, parentId });
          else await post('/orgs', { name, type, parentId });
          toast('已保存'); closeModal(); nav('orgs');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: org ? `编辑组织 · ${org.name}` : '新增组织', body, footer });
  }

  async function orgDisable(id) {
    try {
      const r = await delReq(`/orgs/${id}`);
      toast('组织已停用'); nav('orgs');
    } catch (e) { toast(e.message, 'err'); }
  }

  // ============ 系统管理：员工管理 ============
  ROUTES.sysusers = async function (page) {
    const [orgs, emps] = await Promise.all([get('/orgs'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>员工管理</h2><div class="desc">公司员工台账：按组织/关键词筛选，新增、编辑、办理离职（保留历史档案）</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    const isAdmin = hasRole('system_admin');
    bar.innerHTML = `
      <span>组织：</span><select id="empOrg"><option value="">全部</option>
        ${(orgs.items || []).filter(o => o.valid).map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}
      </select>
      <span>关键词：</span><input id="empKw" placeholder="编号/姓名/岗位" style="width:160px">
      <button class="btn sm" id="empSearch">查询</button>
      ${isAdmin ? `
        <button class="btn sm" id="empTpl" style="margin-left:auto">⬇ 下载模板</button>
        <button class="btn sm primary" id="empImport">⇧ 批量导入</button>` : ''}
      <button class="btn sm primary" id="empNew" ${isAdmin ? '' : 'style="margin-left:auto"'}>+ 新增员工</button>
      <input type="file" id="empFile" accept=".xlsx,.xls" hidden>`;
    card.appendChild(bar);
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>编号</th><th>姓名</th><th>所属组织</th><th>岗位</th><th>职级</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    card.appendChild(t);
    page.appendChild(card);

    const renderRows = (items) => {
      tb.innerHTML = '';
      (items || []).forEach(e => {
        const tr = el('tr');
        const statusZh = e.status === 'left' ? '<span class="badge gray">已离职</span>' : '<span class="badge green">在职</span>';
        tr.innerHTML = `<td><b>${esc(e.id)}</b></td><td>${esc(e.name)}</td><td>${esc(e.org_name || '')}</td>
          <td>${esc(e.position || '—')}</td><td>${esc(e.level || '—')}</td><td>${statusZh}</td><td></td>`;
        const act = $('td:last-child', tr);
        if (e.status !== 'left') {
          // 编辑/离职仅 system_admin/hr/coordinator（unit_admin 仅可新增员工）
          if (hasRole('system_admin', 'coordinator', 'hr')) {
            const eb = el('button', 'btn sm', '编辑');
            eb.onclick = () => empEdit(e.id, orgs.items || []);
            act.appendChild(eb);
            const lb = el('button', 'btn sm danger', '离职');
            lb.onclick = () => empLeave(e.id, e.name);
            act.appendChild(lb);
          } else {
            act.appendChild(el('span', 'muted', '仅管理员可操作'));
          }
        }
        tb.appendChild(tr);
      });
      if (!(items || []).length) tb.innerHTML = '<tr><td colspan="7" class="empty">暂无员工</td></tr>';
    };
    renderRows(emps.items || []);

    const doSearch = async () => {
      const q = new URLSearchParams();
      const o = $('#empOrg').value; const kw = $('#empKw').value.trim();
      if (o) q.set('orgId', o);
      if (kw) q.set('kw', kw);
      const r = await get('/employees' + (q.toString() ? '?' + q.toString() : ''));
      renderRows(r.items || []);
    };
    $('#empSearch').onclick = doSearch;
    $('#empOrg').onchange = doSearch;
    $('#empKw').onkeydown = (ev) => { if (ev.key === 'Enter') doSearch(); };
    $('#empNew').onclick = () => empEdit(null, orgs.items || []);

    // ===== 批量导入（仅 system_admin 显示按钮）=====
    if (isAdmin) {
      // 下载导入模板
      $('#empTpl').onclick = async () => {
        const res = await fetch('/api/import/template/employees', { headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {} });
        if (!res.ok) { toast('模板下载失败', 'err'); return; }
        const blob = await res.blob();
        const a = el('a');
        a.href = URL.createObjectURL(blob);
        a.download = '员工导入模板.xlsx';
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
        toast('模板已下载（员工编号/姓名/所属单位ID 为必填）');
      };
      // 选择文件后自动上传
      $('#empImport').onclick = () => $('#empFile').click();
      $('#empFile').onchange = async () => {
        const f = $('#empFile').files[0];
        if (!f) return;
        $('#empFile').value = '';
        const fd = new FormData();
        fd.append('file', f);
        toast(`正在导入 ${f.name}…`);
        try {
          const r = await api('POST', '/import/employees', fd);
          renderImportResult(r, f.name);
          nav('sysusers'); // 刷新列表
        } catch (e) { toast(`导入失败：${e.message}`, 'err'); }
      };
    }

    // 导入结果弹窗
    function renderImportResult(r, fileName) {
      const body = el('div');
      body.className = 'detail-list';
      body.innerHTML = `
        <div class="dl"><span class="k">文件</span><span class="v">${esc(fileName)}</span></div>
        <div class="dl"><span class="k">成功导入</span><span class="v"><b style="color:var(--success)">${r.created || 0}</b> 人</span></div>
        <div class="dl"><span class="k">跳过</span><span class="v">${(r.skipped || 0) - (r.duplicate || 0) - (r.orgMissing || 0)} 行（空行/缺字段/格式错）</span></div>
        ${r.duplicate ? `<div class="dl"><span class="k">重复</span><span class="v">${r.duplicate} 条（员工编号已存在，自动跳过）</span></div>` : ''}
        ${r.orgMissing ? `<div class="dl"><span class="k">组织错误</span><span class="v">${r.orgMissing} 条（组织不存在或已停用）</span></div>` : ''}
        ${(r.errors || []).length ? `<div class="mt"><b>明细（前 ${r.errors.length} 条）：</b></div><ul style="max-height:200px;overflow:auto;font-size:12px;color:var(--danger);padding-left:18px">${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : '<div class="mt" style="color:var(--success)">✓ 全部行校验通过</div>'}`;
      openModal({ title: '批量导入结果', body, width: 'lg' });
    }
  };

  async function empEdit(id, orgs) {
    let emp = null;
    if (id) {
      const r = await get('/employees');
      emp = (r.items || []).find(e => e.id === id);
    }
    const body = el('div');
    const orgOpts = orgs.filter(o => o.valid).map(o => `<option value="${esc(o.id)}" ${emp && emp.org_id === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
    body.innerHTML = `
      <div class="form-grid">
        ${emp ? '' : '<label>员工编号<input id="empId" placeholder="如 E0601"></label>'}
        <label>姓名<input id="empName" value="${emp ? esc(emp.name) : ''}"></label>
        <label>所属组织<select id="empOrgSel"><option value="">—</option>${orgOpts}</select></label>
        <label>岗位<input id="empPos" value="${emp ? esc(emp.position || '') : ''}" placeholder="如 交付工程师"></label>
        <label>职级<input id="empLevel" value="${emp ? esc(emp.level || '') : ''}" placeholder="如 P3"></label>
      </div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', emp ? '保存修改' : '新增员工'); b.onclick = async () => {
        const name = $('#empName').value.trim();
        const orgId = $('#empOrgSel').value;
        if (!name) { toast('姓名不能为空', 'err'); return; }
        if (!orgId) { toast('请选择所属组织', 'err'); return; }
        try {
          if (emp) await put(`/employees/${emp.id}`, { name, orgId, position: $('#empPos').value.trim(), level: $('#empLevel').value.trim() });
          else await post('/employees', { id: $('#empId').value.trim(), name, orgId, position: $('#empPos').value.trim(), level: $('#empLevel').value.trim() });
          toast('已保存'); closeModal(); nav('sysusers');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: emp ? `编辑员工 · ${emp.name}` : '新增员工', body, footer });
  }

  async function empLeave(id, name) {
    try {
      const r = await delReq(`/employees/${id}`);
      toast(`员工 ${name} 已办理离职（账号已停用）`); nav('sysusers');
    } catch (e) { toast(e.message, 'err'); }
  }

  // ============ 系统管理：账号管理 ============
  const ROLES_ZH = {
    system_admin: '系统管理员', coordinator: '统筹办', business: '业务部门', branch_head: '分公司负责人',
    unit_admin: '单位管理员', mentor: '导师', assessor: '独立考核人', learner: '学员', hr: '人力资源', finance: '财务',
  };
  ROUTES.accounts = async function (page) {
    const [users, emps] = await Promise.all([get('/users'), get('/employees')]);
    page.innerHTML = '';
    const head = el('div', 'page-head');
    head.innerHTML = `<div><h2>账号管理</h2><div class="desc">系统登录账号：绑定员工一人一账号，可分配角色（可兼任）、重置密码、启停</div></div>`;
    page.appendChild(head);

    const card = el('div', 'card');
    const bar = el('div', 'filter-bar');
    bar.innerHTML = `<button class="btn sm primary" id="userNew" style="margin-left:auto">+ 新建账号</button>`;
    card.appendChild(bar);
    const t = el('table', 'tbl');
    t.innerHTML = `<thead><tr><th>ID</th><th>用户名</th><th>显示名</th><th>绑定员工</th><th>组织</th><th>角色</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody>`;
    const tb = $('tbody', t);
    card.appendChild(t);
    page.appendChild(card);

    const roleZh = (rolesStr) => {
      try { return JSON.parse(rolesStr || '[]').map(r => ROLES_ZH[r] || r).join('、'); } catch { return rolesStr; }
    };
    (users.items || []).forEach(u => {
      const tr = el('tr');
      const activeZh = u.active ? '<span class="badge green">启用</span>' : '<span class="badge gray">停用</span>';
      tr.innerHTML = `<td>${u.id}</td><td><b>${esc(u.username)}</b></td><td>${esc(u.display_name || '—')}</td>
        <td>${esc(u.emp_name || '—')}</td><td>${esc(u.org_name || '—')}</td><td style="max-width:200px">${esc(roleZh(u.roles))}</td>
        <td>${activeZh}</td><td></td>`;
      const act = $('td:last-child', tr);
      if (u.username !== 'admin') {
        const rb = el('button', 'btn sm', '角色');
        rb.onclick = () => userRoles(u.id, u.username);
        act.appendChild(rb);
        const pb = el('button', 'btn sm', '重置密码');
        pb.onclick = () => userReset(u.id, u.username);
        act.appendChild(pb);
        const ab = el('button', 'btn sm', u.active ? '停用' : '启用');
        ab.onclick = () => userActive(u.id, u.username, u.active);
        act.appendChild(ab);
      }
      tb.appendChild(tr);
    });
    $('#userNew').onclick = () => userCreate(emps.items || []);
  };

  async function userCreate(emps) {
    const body = el('div');
    const empOpts = (emps || []).filter(e => e.status !== 'left').map(e => `<option value="${esc(e.id)}">${esc(e.id)} ${esc(e.name)}</option>`).join('');
    body.innerHTML = `
      <div class="form-grid">
        <label>用户名<input id="uName" placeholder="如 zhang3"></label>
        <label>初始密码<input id="uPwd" type="password" placeholder="至少 6 位"></label>
        <label>显示名<input id="uDisp" placeholder="如 张三"></label>
        <label>绑定员工<select id="uEmp"><option value="">（不绑定）</option>${empOpts}</select></label>
        <label style="grid-column:1/-1">角色（可多选）<div id="uRoles"></div></label>
      </div>`;
    const roleBox = $('div#uRoles', body);
    roleBox.innerHTML = Object.entries(ROLES_ZH).map(([k, v]) =>
      `<label class="chk"><input type="checkbox" value="${k}">${v}</label>`).join('') +
      '<style>.chk{display:inline-flex;align-items:center;gap:4px;margin:4px 10px 4px 0;font-size:12.5px}</style>';
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '创建账号'); b.onclick = async () => {
        const roles = [...document.querySelectorAll('#uRoles input:checked')].map(i => i.value);
        if (roles.length < 1) { toast('请至少选择一个角色', 'err'); return; }
        try {
          await post('/users', { username: $('#uName').value.trim(), password: $('#uPwd').value, displayName: $('#uDisp').value.trim(), roles, employeeId: $('#uEmp').value || null });
          toast('账号已创建'); closeModal(); nav('accounts');
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: '新建账号', body, footer });
  }

  async function userRoles(id, username) {
    const r = await get('/users');
    const u = (r.items || []).find(x => x.id === id);
    if (!u) return;
    const body = el('div');
    body.innerHTML = `<div style="margin-bottom:10px">为账号 <b>${esc(username)}</b> 重新分配角色（可兼任）：</div><div id="rlBox"></div>`;
    let cur = [];
    try { cur = JSON.parse(u.roles || '[]'); } catch {}
    const box = $('div#rlBox', body);
    box.innerHTML = Object.entries(ROLES_ZH).map(([k, v]) =>
      `<label class="chk"><input type="checkbox" value="${k}" ${cur.includes(k) ? 'checked' : ''}>${v}</label>`).join('') +
      '<style>.chk{display:inline-flex;align-items:center;gap:4px;margin:4px 10px 4px 0;font-size:12.5px}</style>';
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '保存角色'); b.onclick = async () => {
        const roles = [...document.querySelectorAll('#rlBox input:checked')].map(i => i.value);
        if (roles.length < 1) { toast('至少保留一个角色', 'err'); return; }
        try { await put(`/users/${id}/roles`, { roles }); toast('角色已更新'); closeModal(); nav('accounts'); } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: '分配角色', body, footer });
  }

  async function userReset(id, username) {
    const body = el('div');
    body.innerHTML = `<div class="form-grid"><label>新密码（至少 6 位）<input id="nPwd" type="password"></label></div>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '重置密码'); b.onclick = async () => {
        const pwd = $('#nPwd').value;
        if (pwd.length < 6) { toast('密码至少 6 位', 'err'); return; }
        try { await post(`/users/${id}/reset-password`, { password: pwd }); toast(`${username} 密码已重置`); closeModal(); } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: `重置密码 · ${username}`, body, footer });
  }

  async function userActive(id, username, curActive) {
    try {
      await put(`/users/${id}/active`, { active: curActive ? 0 : 1 });
      toast(`${username} 已${curActive ? '停用' : '启用'}`); nav('accounts');
    } catch (e) { toast(e.message, 'err'); }
  }

  // ============ 通用审批流面板（任务/需求/考核/版本详情共用） ============
  const FLOW_STYLE = {
    running: ['进行中', 'amber'], approved: ['已通过', 'green'],
    rejected: ['已驳回', 'red'], withdrawn: ['已撤回', 'gray'], cancelled: ['已取消', 'gray'],
  };
  const NODE_STYLE = { pending: ['待审批', 'amber'], approved: ['已通过', 'green'], rejected: ['已驳回', 'red'], skipped: ['已跳过', 'gray'] };

  /** 渲染单条审批流的节点链路 */
  function flowChain(flow) {
    const chain = el('div', 'flow-chain');
    chain.style.cssText = 'display:flex;gap:0;flex-wrap:wrap;align-items:stretch;margin:6px 0 10px';
    (flow.nodes || []).forEach((n, i) => {
      const [nLabel, nCls] = NODE_STYLE[n.status] || [n.status, 'gray'];
      const step = el('div', `flow-node ${nCls}`);
      step.style.cssText = 'flex:1;min-width:150px;border:1px solid var(--border,#ddd);border-radius:8px;padding:10px;position:relative;margin:0 6px';
      step.innerHTML = `
        <div style="font-size:11px;color:#888">第 ${n.step_no} 级 · ${esc(n.role_label || '审批人')}</div>
        <div style="font-weight:600;margin:4px 0">${esc(n.approver_name || n.approver_id)}</div>
        <div><span class="badge ${nCls}">${nLabel}</span></div>
        ${n.comment ? `<div style="font-size:12px;color:#555;margin-top:6px">意见：${esc(n.comment)}</div>` : ''}
        ${n.decided_at ? `<div style="font-size:11px;color:#999;margin-top:4px">${fmtDate(n.decided_at)}</div>` : ''}`;
      if (i < (flow.nodes || []).length - 1) {
        const arrow = el('div', 'flow-arrow');
        arrow.style.cssText = 'align-self:center;color:#bbb;font-weight:700';
        arrow.textContent = '→';
        chain.appendChild(step); chain.appendChild(arrow);
      } else chain.appendChild(step);
    });
    return chain;
  }

  /** 申请发起表单（选人即可，多级 = 多行） */
  function approvalInitForm(opts, onDone) {
    const body = el('div');
    const hint = el('div', 'desc', `发起「${opts.title || opts.objectId}」的审批流：审批人将按顺序逐级审批，全部通过后业务单据状态自动推进。`);
    body.appendChild(hint);
    const item = el('div');
    item.innerHTML = `<div class="form-item" style="margin-top:10px"><label class="req">审批链（按顺序，至少 1 级）</label></div>`;
    body.appendChild(item);
    const rows = el('div'); rows.id = 'apprRows';
    const addRow = (empId = '', role = '') => {
      const r = el('div', 'form-item');
      r.style.cssText = 'display:flex;gap:8px;margin-bottom:8px;align-items:center';
      r.innerHTML = `
        <span style="color:#888;font-size:12px">第 ${rows.children.length + 1} 级</span>
        <select style="flex:1;min-width:180px;padding:8px">${(EMP_LIST || []).map(e => `<option value="${esc(e.id)}" ${e.id === empId ? 'selected' : ''}>${esc(e.name)} (${esc(e.id)})</option>`).join('')}</select>
        <input placeholder="角色（如：分公司负责人）" value="${esc(role)}" style="flex:1;min-width:140px;padding:8px">`;
      rows.appendChild(r);
    };
    addRow();
    body.appendChild(rows);
    const more = el('button', 'btn sm', '+ 增加一级');
    more.onclick = () => { addRow(); };
    body.appendChild(more);
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '发起审批'); b.onclick = async () => {
        const approvers = [];
        $$('#apprRows .form-item').forEach(r => {
          const emp = $('select', r)?.value;
          const role = $('input', r)?.value.trim();
          if (emp) approvers.push({ employeeId: emp, roleLabel: role || '审批人' });
        });
        if (!approvers.length) { toast('请选择至少一位审批人', 'err'); return; }
        try {
          await post('/approvals', { ...opts, approvers });
          toast('审批流已发起'); onDone();
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: `发起审批 · ${opts.objectId}`, body, footer, width: 'lg' });
  }

  /**
   * 通用审批流程面板
   * @param {HTMLElement} container 注入点
   * @param {object} opts { objectType, objectId, title }
   */
  async function renderApprovalFlow(container, opts) {
    container.innerHTML = '';
    const head = el('div', 'card-head');
    head.innerHTML = `<span>审批流程</span><span style="font-size:12px;color:#999;margin-left:8px">多级顺序审批 · 全部通过后自动推进业务状态</span>`;
    container.appendChild(head);

    let flows = [];
    try { flows = (await get(`/approvals?objectType=${encodeURIComponent(opts.objectType)}&objectId=${encodeURIComponent(opts.objectId)}`)).items || []; }
    catch { flows = []; }

    if (!flows.length) {
      const emptyRow = el('div', 'empty-state', '尚未发起审批流');
      emptyRow.style.cssText = 'padding:16px;text-align:center;color:#999;font-size:13px';
      container.appendChild(emptyRow);
      if (hasRole('system_admin', 'coordinator')) {
        const initBtn = el('button', 'btn sm primary', '+ 发起审批');
        initBtn.style.marginTop = '8px';
        initBtn.onclick = () => approvalInitForm(opts, () => {
          // 发起成功后：若提供了 _refresh 则整体重开详情；否则原地重汇面板
          if (opts._refresh) opts._refresh();
          else renderApprovalFlow(container, opts);
        });
        container.appendChild(initBtn);
      }
      return;
    }
    // 最新一条（当前展示用）
    const flow = flows[0];
    const [fLabel, fCls] = FLOW_STYLE[flow.status] || [flow.status, 'gray'];
    const meta = el('div');
    meta.style.cssText = 'display:flex;gap:12px;align-items:center;margin:8px 0';
    meta.innerHTML = `
      <b>${esc(flow.title || '')}</b>
      <span class="badge ${fCls}">${fLabel}</span>
      <span style="color:#888;font-size:12px">发起人：${esc(flow.creator_name || flow.creator_id)}</span>
      <span style="color:#888;font-size:12px">${fmtDate(flow.created_at)}</span>
      ${flow.finished_at ? `<span style="color:#888;font-size:12px">结束：${fmtDate(flow.finished_at)}</span>` : ''}`;
    container.appendChild(meta);
    container.appendChild(flowChain(flow));

    // 当前操作：审批人处理 / 发起人撤回
    const me = ME?.employee_id;
    const actionBar = el('div');
    actionBar.style.cssText = 'display:flex;gap:8px;margin-top:6px';
    const cur = (flow.nodes || []).find(n => n.step_no === flow.current_step);
    if (flow.status === 'running') {
      if (cur && cur.approver_id === me && cur.status === 'pending') {
        const pass = el('button', 'btn sm success', '通过');
        pass.onclick = () => approveDecide(cur.id, 'approve', opts);
        const reject = el('button', 'btn sm danger', '驳回');
        reject.onclick = () => approveDecide(cur.id, 'reject', opts);
        actionBar.appendChild(pass); actionBar.appendChild(reject);
      } else if (flow.creator_id === me) {
        const w = el('button', 'btn sm warn', '撤回');
        w.onclick = async () => {
          try { await post(`/approvals/${flow.id}/withdraw`); toast('已撤回');
            if (opts._refresh) opts._refresh(); else renderApprovalFlow(container, opts);
          }
          catch (e) { toast(e.message, 'err'); }
        };
        actionBar.appendChild(w);
      }
    }
    if (actionBar.children.length) container.appendChild(actionBar);
  }

  /** 审批通过/驳回（带意见） */
  function approveDecide(nodeId, decision, opts) {
    const body = el('div');
    body.innerHTML = `<label>审批意见（${decision === 'approve' ? '通过' : '驳回'}）</label>
      <textarea id="apprComment" style="width:100%;min-height:80px;margin-top:8px" placeholder="${decision === 'approve' ? '同意 / 补充意见…' : '请说明驳回原因…'}"></textarea>`;
    const footer = [
      (() => { const b = el('button', 'btn', '取消'); b.onclick = closeModal; return b; })(),
      (() => { const b = el('button', 'btn primary', '确认' + (decision === 'approve' ? '通过' : '驳回')); b.onclick = async () => {
        try {
          await post(`/approvals/nodes/${nodeId}/decide`, { decision, comment: $('#apprComment').value.trim() });
          toast(decision === 'approve' ? '已通过' : '已驳回');
          // 若在详情弹窗内操作：关闭意见窗并整体刷新详情（状态徽章与流程链同步更新）
          closeModal();
          if (opts._refresh) opts._refresh();
          else { const host = document.getElementById('flowHost'); if (host) renderApprovalFlow(host, opts); }
        } catch (e) { toast(e.message, 'err'); }
      }; return b; })(),
    ];
    openModal({ title: decision === 'approve' ? '审批通过' : '驳回', body, footer });
  }

  /** 版本审批流弹窗（auditing 版本专用） */
  function versionApprovalModal(capId, v) {
    const body = el('div');
    const flowHost = el('div'); flowHost.id = 'flowHost';
    body.appendChild(flowHost);
    const opts = {
      objectType: 'capability_version', objectId: String(v.id),
      title: `能力标准发布审批 · ${v.version_no}`, _refresh: () => capabilityDetail(capId),
    };
    renderApprovalFlow(flowHost, opts);
    const footer = [(() => { const b = el('button', 'btn', '关闭'); b.onclick = closeModal; return b; })()];
    openModal({ title: `版本审批流 · ${v.version_no}`, body, footer, width: 'lg' });
  }

  window.__fw = { api, get, post, toast, openModal, closeModal, tStatusSafe, STATUS, fmtDate, myRoles, hasRole, canSee };

  // ============ 启动 ============
  (async function boot() {
    const savedUser = localStorage.getItem('fw_user');
    if (TOKEN && savedUser) { try { ME = JSON.parse(savedUser); } catch { ME = null; } }
    if (!TOKEN) { renderLogin(); return; }
    // 校验 token
    try {
      const r = await get('/auth/me');
      ME = r.user; localStorage.setItem('fw_user', JSON.stringify(ME));
      renderLayout(); nav('dashboard');
      // 预载员工列表（审批流发起选人）
      try { EMP_LIST = (await get('/employees')).items || EMP_LIST; } catch {}
    } catch { renderLogin(); }
  })();
})();
