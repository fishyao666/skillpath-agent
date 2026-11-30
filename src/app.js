/* SkillPath - 原型交互层 */
(function () {
  'use strict';

  var D = window.SkillPathData;
  var BKT = window.SkillPathBKT;
  var Planner = window.SkillPathPlanner;
  var Scheduler = window.SkillPathScheduler;
  var Metrics = window.SkillPathMetrics;
  var Auth = window.SkillPathAuth;
  var Engine = window.SkillPathEngine;
  var AI = window.SkillPathAI;

  var currentUser = Auth.current();
  var state = currentUser ? (Engine.load(null, Auth.stateKey(currentUser)) || Engine.createState()) : Engine.createState();
  var route = currentUser ? 'app' : 'landing';
  var authMode = 'login';
  var stage = state.stage || 'home';
  var activeLearnId = null;
  var draft = { code: {}, practical: {}, explain: {} };
  var lastTestResults = null;
  var sandboxToken = 0;
  var sandboxHandler = null;

  var main = document.getElementById('main');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pct(v) { return (v * 100).toFixed(0) + '%'; }
  function colorFor(p) {
    if (p >= D.defaults.masteredThreshold) return '#16864f';
    if (p >= D.defaults.masteryThreshold) return '#2f6df6';
    if (p >= 0.4) return '#c18312';
    return '#cf3b3b';
  }
  function tagFor(p) {
    var l = BKT.masteryLabel(p, D.defaults.masteryThreshold);
    return '<span class="tag ' + l.color + '">' + l.label + ' ' + pct(p) + '</span>';
  }

  function persist() {
    Engine.save(state, null, currentUser ? Auth.stateKey(currentUser) : null);
    if (route === 'app') { renderSidebar(); renderInsights(); }
  }

  function updateAiStatus() {
    var ready = !!(AI && AI.isReady());
    var label = ready ? 'AI 服务已连接 · 智能评分与检索可用' : 'AI 服务未连接 · 使用本地降级';
    var dot = document.getElementById('aiStatusDot');
    if (dot) dot.className = 'status-dot' + (ready ? ' live' : '');
    var s = document.getElementById('aiServiceStatus');
    if (s) s.textContent = label;
    var hint = document.getElementById('aiServiceHint');
    if (hint) hint.textContent = ready ? 'DeepSeek 代理已就绪' : '需启动本地 AI 代理';
  }

  function setStage(s) {
    stage = s;
    state.stage = s;
    persist();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- Shell ---------------- */

  function renderNav() {
    var dots = {
      home: document.getElementById('dotHome'),
      settings: document.getElementById('dotSettings'),
      diagnostic: document.getElementById('dotDiagnostic'),
      path: document.getElementById('dotPath'),
      learn: document.getElementById('dotLearn'),
      review: document.getElementById('dotReview'),
      eval: document.getElementById('dotEval')
    };
    var diagnosticDone = Object.keys(state.diagnostic).length;
    dots.diagnostic.className = 'nav-dot ' + (diagnosticDone === D.knowledgePoints.length ? 'done' : diagnosticDone ? 'live' : '');
    dots.path.className = 'nav-dot ' + (state.plan ? 'done' : '');
    dots.learn.className = 'nav-dot ' + (state.attempts.length ? (state.completed.length >= D.knowledgePoints.length ? 'done' : 'live') : '');
    dots.review.className = 'nav-dot ' + (Object.keys(state.reviews).some(function (k) { return state.reviews[k].repetitions > 0; }) ? 'live' : '');
    dots.eval.className = 'nav-dot ' + (state.predictions.length ? 'live' : '');
    dots.home.className = 'nav-dot done';
    dots.settings.className = 'nav-dot';
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-stage') === stage);
    });
  }

  function renderSidebar() {
    var m = Engine.decayedMastery(state, Date.now());
    var mastered = D.knowledgePoints.filter(function (n) { return m[n.id] >= D.defaults.masteredThreshold; }).length;
    document.getElementById('goalTitle').textContent = state.goalTitle || '两天内掌握 Agent 开发';
    document.getElementById('goalMeta').textContent =
      '已诊断 ' + Object.keys(state.diagnostic).length + '/' + D.knowledgePoints.length +
      ' · 已掌握 ' + mastered + '/' + D.knowledgePoints.length;
    var html = D.knowledgePoints.map(function (n) {
      var p = m[n.id] || 0;
      return '<div class="mini-row"><span class="mini-name" title="' + esc(n.name) + '">' + esc(n.short) + '</span>' +
        '<span class="mini-val">' + p.toFixed(2) + '</span>' +
        '<span class="mini-bar"><i style="width:' + (p * 100).toFixed(0) + '%;background:' + colorFor(p) + '"></i></span></div>';
    }).join('');
    document.getElementById('miniMastery').innerHTML = html;
  }

  function renderInsights() {
    var m = Engine.decayedMastery(state, Date.now());
    var out = [];
    var weak = D.knowledgePoints.filter(function (n) { return (m[n.id] || 0) < D.defaults.masteryThreshold; });
    if (Object.keys(state.diagnostic).length < D.knowledgePoints.length) {
      out.push(['warn', '诊断尚未完成，当前掌握度仅为估计。建议完成全部 ' + D.knowledgePoints.length + ' 题后再看路径。']);
    }
    if (state.plan) {
      if (!state.plan.feasible) {
        out.push(['risk', '预计学习时长 <b>' + Math.round(state.plan.totalMinutes / 60) + 'h</b> 超出 ' + state.deadlineHours + 'h 预算，后段任务已标记为超预算。']);
      }
      var hi = state.plan.gaps.filter(function (g) { return g.type === 'pseudo-mastery'; });
      if (hi.length) out.push(['risk', '检测到 <b>' + hi.length + '</b> 处伪掌握：答对但前置薄弱，建议回验。']);
      var blocked = state.plan.gaps.filter(function (g) { return g.type === 'blocked'; });
      if (blocked.length) out.push(['warn', '存在 <b>' + blocked.length + '</b> 处连锁薄弱，路径已优先处理前置。']);
    }
    if (state.attempts.length) {
      var rate = Metrics.taskPassRate(state.attempts);
      out.push([rate >= 0.7 ? 'good' : 'risk', '当前验证通过率 <b>' + pct(rate) + '</b>（' + state.attempts.length + ' 次尝试）。']);
    }
    if (weak.length === 0) out.push(['good', '全部知识点达到基本掌握阈值，可进入保持率检验。']);
    document.getElementById('insights').innerHTML = out.map(function (x) {
      return '<div class="insight ' + x[0] + '">' + x[1] + '</div>';
    }).join('') || '<div class="insight">开始诊断后，这里会给出动态风险提示。</div>';
  }

  function render() {
    if (route === 'landing') return renderLanding();
    if (route === 'auth') return renderAuth();
    if (!currentUser) { route = 'landing'; return renderLanding(); }
    renderNav();
    renderSidebar();
    renderInsights();
    updateAiStatus();
    if (stage === 'home') renderHome();
    else if (stage === 'diagnostic') renderDiagnostic();
    else if (stage === 'path') renderPath();
    else if (stage === 'learn') renderLearn();
    else if (stage === 'review') renderReview();
    else if (stage === 'settings') renderSettings();
    else renderEval();
  }

  function showRoute(r) {
    route = r;
    document.getElementById('landingView').hidden = r !== 'landing';
    document.getElementById('authView').hidden = r !== 'auth';
    document.getElementById('appShell').hidden = r !== 'app';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- 首页 / 登录 ---------------- */

  function renderLanding() {
    document.getElementById('btnLandingLogin').textContent = currentUser ? '进入应用' : '登录';
  }

  function renderAuth() {
    var reg = authMode === 'register';
    document.getElementById('authTitle').textContent = reg ? '创建账号' : '欢迎回来';
    document.getElementById('authSubtitle').textContent = reg ? '注册后即可保存你的学习进度' : '登录后继续你的学习路径';
    document.getElementById('fieldName').hidden = !reg;
    document.getElementById('fieldPassword2').hidden = !reg;
    document.getElementById('btnAuthSubmit').textContent = reg ? '注册并进入' : '登录';
    document.getElementById('authPassword').autocomplete = reg ? 'new-password' : 'current-password';
    Array.prototype.forEach.call(document.querySelectorAll('.auth-tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-auth-mode') === authMode);
    });
    document.getElementById('authError').hidden = true;
  }

  function setAuthMode(mode) {
    authMode = mode;
    renderAuth();
  }

  function authError(msg) {
    var box = document.getElementById('authError');
    box.textContent = msg;
    box.hidden = false;
  }

  function submitAuth() {
    var input = {
      name: document.getElementById('authName').value,
      email: document.getElementById('authEmail').value,
      password: document.getElementById('authPassword').value
    };
    var res;
    if (authMode === 'register') {
      var again = document.getElementById('authPassword2').value;
      if (input.password !== again) return authError('两次输入的密码不一致');
      res = Auth.register(input);
    } else {
      res = Auth.login(input);
    }
    if (!res.ok) return authError(res.error);
    enterApp(res.user);
  }

  function enterDemo() {
    var demo = Auth.ensureDemo();
    var res = Auth.login({ email: demo.email, password: demo.password });
    if (!res.ok) return authError(res.error);
    enterApp(res.user);
  }

  function enterApp(user) {
    currentUser = user;
    state = Engine.load(null, Auth.stateKey(user)) || Engine.createState();
    if (!state.plan) Engine.recomputePlan(state);
    stage = state.stage || 'home';
    activeLearnId = null;
    lastTestResults = null;
    draft = { code: {}, practical: {}, explain: {} };
    document.getElementById('userAvatar').textContent = (user.name || '学').slice(0, 1);
    document.getElementById('userName').textContent = user.name;
    document.getElementById('deadlineHours').value = state.deadlineHours;
    Engine.save(state, null, Auth.stateKey(user));
    showRoute('app');
    if (AI) AI.check().then(updateAiStatus);
  }

  function logout() {
    Auth.logout();
    currentUser = null;
    state = Engine.createState();
    document.getElementById('userMenu').hidden = true;
    showRoute('landing');
  }

  /* ---------------- 学习总览 ---------------- */

  function renderHome() {
    var m = Engine.decayedMastery(state, Date.now());
    var mastered = D.knowledgePoints.filter(function (n) { return m[n.id] >= D.defaults.masteredThreshold; }).length;
    var diagDone = Object.keys(state.diagnostic).length;
    var overall = D.knowledgePoints.reduce(function (s, n) { return s + (m[n.id] || 0); }, 0) / D.knowledgePoints.length;
    var hour = new Date().getHours();
    var greet = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    var next = state.plan && state.plan.steps.filter(function (s) { return state.completed.indexOf(s.id) === -1; })[0];
    var cta = diagDone < D.knowledgePoints.length
      ? { label: '继续诊断测试', stage: 'diagnostic', hint: '还有 ' + (D.knowledgePoints.length - diagDone) + ' 道题未作答' }
      : next ? { label: '继续学习：' + next.name, stage: 'learn', hint: '预计 ' + next.minutes + ' 分钟 · 优先级 ' + next.score.toFixed(2) }
      : { label: '查看学习效果', stage: 'eval', hint: '所有节点已完成，进入保持率检验' };

    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Overview</div><h1>' + greet + '，' + esc(currentUser ? currentUser.name : '学习者') + '</h1>' +
      '<p class="lead">这是你的自适应学习工作台。系统会持续根据掌握度调整路径，你只需要关注当前推荐的那一步。</p></div>');
    h.push('<div class="home-hero"><div><h2>' + esc(state.goalTitle || '两天内掌握 Agent 开发') + '</h2>' +
      '<p>' + esc(cta.hint) + ' · 目标周期 ' + state.deadlineHours + ' 小时</p>' +
      '<div class="row" style="margin-top:14px"><button class="btn primary" data-action="goto" data-stage="' + cta.stage + '">' + esc(cta.label) + ' →</button>' +
      '<button class="btn" data-action="goto" data-stage="path">查看知识图谱</button></div></div>' +
      '<div class="home-ring" style="--ring:' + (overall * 100).toFixed(0) + '%"><span>' + pct(overall) + '</span></div></div>');
    h.push('<div class="stat-grid">' +
      '<div class="stat"><div class="stat-label">诊断完成</div><div class="stat-value">' + diagDone + '/' + D.knowledgePoints.length + '</div><div class="stat-note">初始掌握度估计</div></div>' +
      '<div class="stat"><div class="stat-label">已掌握节点</div><div class="stat-value">' + mastered + '</div><div class="stat-note">阈值 ' + D.defaults.masteredThreshold + '</div></div>' +
      '<div class="stat"><div class="stat-label">待学步骤</div><div class="stat-value">' + (state.plan ? state.plan.steps.length : '—') + '</div><div class="stat-note">已跳过 ' + (state.plan ? state.plan.skipped.length : 0) + ' 个重复节点</div></div>' +
      '<div class="stat"><div class="stat-label">验证尝试</div><div class="stat-value">' + state.attempts.length + '</div><div class="stat-note">通过率 ' + Metrics.formatPercent(Metrics.taskPassRate(state.attempts)) + '</div></div>' +
      '</div>');
    h.push('<div class="quick-grid">' +
      quick('◎', '诊断测试', '用题目定位薄弱点', 'diagnostic') +
      quick('⌘', '动态路径', '依赖图与断层检测', 'path') +
      quick('◷', '间隔复习', '守住长期知识保持', 'review') +
      '</div>');
    h.push('<div class="card" style="margin-top:16px"><div class="card-head"><h2>最近活动</h2>' +
      '<button class="btn sm" data-action="goto" data-stage="eval">完整评估报告</button></div>');
    var events = state.attempts.map(function (a) { return { time: a.time, name: D.getNode(a.nodeId) ? D.getNode(a.nodeId).name : a.nodeId, ok: a.passed, kind: a.type }; })
      .concat(Object.keys(state.history).reduce(function (acc, k) {
        return acc.concat(state.history[k].filter(function (x) { return x.type === 'review'; }).map(function (x) {
          return { time: x.time, name: D.getNode(k) ? D.getNode(k).name : k, ok: x.correct, kind: '间隔复习' };
        }));
      }, []))
      .sort(function (a, b) { return b.time - a.time; }).slice(0, 6);
    if (!events.length) h.push('<div class="empty"><b>还没有学习记录</b>从诊断测试开始，系统会逐步填充这里。</div>');
    events.forEach(function (e) {
      h.push('<div class="activity-row"><span class="small muted">' + new Date(e.time).toLocaleDateString('zh-CN') + '</span>' +
        '<span>' + esc(e.name) + ' <span class="muted small">· ' + esc(e.kind) + '</span></span>' +
        '<span class="tag ' + (e.ok ? 'green' : 'red') + '">' + (e.ok ? '通过' : '未通过') + '</span></div>');
    });
    h.push('</div>');
    main.innerHTML = h.join('');
  }

  function quick(icon, title, desc, target) {
    return '<button class="quick" data-action="goto" data-stage="' + target + '"><div class="quick-icon">' + icon + '</div>' +
      '<b>' + esc(title) + '</b><span>' + esc(desc) + '</span></button>';
  }

  /* ---------------- 设置 ---------------- */

  function renderSettings() {
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Settings</div><h1>账号与设置</h1><p class="lead">管理你的学习目标、账号信息和本地数据。</p></div>');
    h.push('<div class="card"><h2>学习目标</h2>');
    h.push('<div class="setting-row"><div class="setting-label"><b>目标名称</b><span>显示在侧栏与总览页</span></div>' +
      '<input type="text" id="settingGoalTitle" value="' + esc(state.goalTitle || '') + '"></div>');
    h.push('<div class="setting-row"><div class="setting-label"><b>目标周期</b><span>2 到 720 小时，修改后自动重算路径</span></div>' +
      '<input type="number" id="settingDeadline" min="2" max="720" value="' + state.deadlineHours + '"></div>');
    h.push('<div class="setting-row"><div class="setting-label"><b>保存设置</b><span>路径会按新目标重新规划</span></div>' +
      '<div><button class="btn primary" data-action="save-goal">保存并重算路径</button></div></div></div>');
    h.push('<div class="card"><h2>账号信息</h2>');
    h.push('<div class="setting-row"><div class="setting-label"><b>昵称</b><span>用于学习总览问候</span></div>' +
      '<div class="row"><input type="text" id="settingName" value="' + esc(currentUser ? currentUser.name : '') + '">' +
      '<button class="btn sm" data-action="save-profile">保存</button></div></div>');
    h.push('<div class="setting-row"><div class="setting-label"><b>邮箱</b><span>本地演示账号</span></div><div>' + esc(currentUser ? currentUser.email : '—') + '</div></div>');
    h.push('<div class="setting-row"><div class="setting-label"><b>注册时间</b><span>数据仅存于本机</span></div><div>' +
      (currentUser && currentUser.createdAt ? new Date(currentUser.createdAt).toLocaleString('zh-CN') : '—') + '</div></div></div>');
    h.push('<div class="card"><h2>AI 服务（可选）</h2>' +
      '<p class="small muted">连接本机代理后，解释题启用语义评分，学习材料可按需生成，并可用检索问答追问。未连接时全部功能自动降级到本地逻辑，不影响学习闭环。</p>' +
      '<div class="setting-row"><div class="setting-label"><b>连接状态</b><span id="aiServiceStatus">' +
      (AI && AI.isReady() ? 'AI 服务已连接 · 智能评分与检索可用' : 'AI 服务未连接 · 使用本地降级') + '</span></div>' +
      '<span class="status-dot" id="aiStatusDot"></span></div>' +
      '<div class="setting-row"><div class="setting-label"><b>服务地址</b><span>默认 http://127.0.0.1:8787</span></div>' +
      '<div class="row"><input type="text" id="aiEndpoint" value="' + esc(AI ? AI.endpoint() : '') + '">' +
      '<button class="btn sm" data-action="save-ai-endpoint">保存并重连</button></div></div>' +
      '<div class="notice">启动方式：在项目目录运行 <code>node server/index.js</code>。密钥只存于本地 .env.local，不会进入前端或单文件版。</div></div>');
    h.push('<div class="card"><h2>学习数据</h2><table class="table"><tbody>' +
      '<tr><td>诊断记录</td><td class="num">' + Object.keys(state.diagnostic).length + '</td></tr>' +
      '<tr><td>观测样本</td><td class="num">' + state.predictions.length + '</td></tr>' +
      '<tr><td>验证尝试</td><td class="num">' + state.attempts.length + '</td></tr>' +
      '<tr><td>复习记录</td><td class="num">' + Object.keys(state.reviews).length + '</td></tr>' +
      '<tr><td>BKT 先验 pInit</td><td class="num mono">' + state.bktParams.pInit.toFixed(2) + '</td></tr>' +
      '</tbody></table><div class="row" style="margin-top:12px"><button class="btn" data-action="export">导出全部数据</button></div></div>');
    h.push('<div class="danger-zone"><h3>危险操作</h3><p class="small">重置只清除当前账号的学习记录，不会影响其他账号，也不会删除账号本身。</p>' +
      '<button class="btn sm" data-action="clear-progress">重置当前学习进度</button></div>');
    main.innerHTML = h.join('');
  }

  /* ---------------- 诊断 ---------------- */

  function renderDiagnostic() {
    var done = Object.keys(state.diagnostic).length;
    var total = D.knowledgePoints.length;
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Step 01 · Diagnostic</div><h1>先测，再学</h1>' +
      '<p class="lead">系统不会先给你一份固定计划。每个知识点一道诊断题，用来估计你的初始掌握度；答错并不只是记一笔，而是会改变后续路径的优先级。</p></div>');
    h.push('<div class="card"><div class="card-head"><h2>诊断进度</h2><span class="small muted">' + done + ' / ' + total + '</span></div>' +
      '<div class="progress"><i style="width:' + (done / total * 100).toFixed(0) + '%"></i></div>' +
      '<div class="row" style="margin-top:12px"><button class="btn primary" data-action="finish-diagnostic" ' + (done < total ? 'disabled' : '') + '>完成诊断并生成学习路径 →</button>' +
      '<span class="small muted">BKT 先验掌握度 ' + state.bktParams.pInit.toFixed(2) + ' · 掌握阈值 ' + D.defaults.masteryThreshold + '</span></div>');
    h.push('<div class="notice" style="margin:10px 0 0">想快速看动态效果？<button class="btn sm" data-action="demo-seed">载入「已有基础的学习者」演示状态</button>' +
      ' 将预置 4 个已掌握节点和 1 处伪掌握断层。</div></div>');

    D.knowledgePoints.forEach(function (n, i) {
      var q = n.diagnostic[0];
      var ans = state.diagnostic[n.id];
      h.push('<div class="q-card ' + (ans ? 'answered' : '') + '" data-qid="' + n.id + '">' +
        '<div class="q-top"><div><div class="q-index">' + esc(n.short) + ' · 依赖：' +
        (n.deps.length ? esc(n.deps.map(function (d) { return D.getNode(d).short; }).join('、')) : '无') + '</div>' +
        '<div class="q-title" style="margin-top:4px">' + esc(q.prompt) + '</div></div>' +
        '<div>' + (ans ? (ans.correct ? '<span class="tag green">已答对</span>' : '<span class="tag red">待补</span>') : '<span class="tag">未作答</span>') + '</div></div>');
      h.push('<div class="options">');
      q.options.forEach(function (o, oi) {
        var cls = '';
        if (ans) {
          if (oi === q.answer) cls = ' correct';
          else if (oi === ans.choice) cls = ' wrong';
        }
        h.push('<label class="opt' + cls + '"><input type="radio" name="q-' + n.id + '" value="' + oi + '" ' +
          (ans && ans.choice === oi ? 'checked' : '') + (ans ? ' disabled' : '') + '><span>' + esc(o) + '</span></label>');
      });
      h.push('</div>');
      if (ans) {
        h.push('<div class="q-feedback ' + (ans.correct ? 'ok' : 'no') + '"><b>' + (ans.correct ? '回答正确。' : '回答有误。') + '</b> ' + esc(q.explain) +
          ' 当前掌握度估计 <b>' + (state.mastery[n.id] || 0).toFixed(2) + '</b>。</div>');
      } else {
        h.push('<div class="row" style="margin-top:10px"><button class="btn sm primary" data-action="diagnostic-submit" data-id="' + n.id + '">提交本题</button></div>');
      }
      h.push('</div>');
    });
    main.innerHTML = h.join('');
  }

  /* ---------------- 知识图谱与路径 ---------------- */

  function layers() {
    var byId = {};
    D.knowledgePoints.forEach(function (n) { byId[n.id] = n; });
    var memo = {};
    function depth(id, visiting) {
      if (memo[id] != null) return memo[id];
      if (visiting[id]) return 0;
      visiting[id] = true;
      var d = byId[id].deps.length ? 1 + Math.max.apply(null, byId[id].deps.map(function (x) { return depth(x, visiting); })) : 0;
      visiting[id] = false;
      memo[id] = d;
      return d;
    }
    D.knowledgePoints.forEach(function (n) { depth(n.id, {}); });
    return memo;
  }

  function graphSVG(mastery) {
    var lay = layers();
    var groups = {};
    D.knowledgePoints.forEach(function (n) {
      var l = lay[n.id];
      (groups[l] = groups[l] || []).push(n);
    });
    var keys = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; });
    var maxRows = Math.max.apply(null, keys.map(function (k) { return groups[k].length; }));
    var W = 150 * keys.length + 190;
    var H = 78 * maxRows + 70;
    var pos = {};
    keys.forEach(function (l) {
      groups[l].forEach(function (n, i) {
        pos[n.id] = { x: 28 + l * 150, y: 36 + i * 78 };
      });
    });
    var h = ['<svg class="graph-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" xmlns="http://www.w3.org/2000/svg">'];
    h.push('<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M 0 0 L 10 5 L 0 10 z" fill="#b9c2cd"/></marker></defs>');
    D.knowledgePoints.forEach(function (n) {
      n.deps.forEach(function (d) {
        if (!pos[d]) return;
        var a = pos[d], b = pos[n.id];
        h.push('<line x1="' + (a.x + 132) + '" y1="' + (a.y + 22) + '" x2="' + (b.x - 4) + '" y2="' + (b.y + 22) +
          '" stroke="#c8d0da" stroke-width="1.4" marker-end="url(#arrow)"/>');
      });
    });
    D.knowledgePoints.forEach(function (n) {
      var p = pos[n.id], v = mastery[n.id] || 0, c = colorFor(v);
      h.push('<g class="graph-node" data-action="graph-node" data-id="' + n.id + '">' +
        '<rect x="' + p.x + '" y="' + p.y + '" width="132" height="44" rx="9" fill="#fff" stroke="' + c + '" stroke-width="1.6"/>' +
        '<text x="' + (p.x + 10) + '" y="' + (p.y + 18) + '" font-size="11.5" font-weight="650" fill="#1f2733">' + esc(n.short) + '</text>' +
        '<text x="' + (p.x + 10) + '" y="' + (p.y + 33) + '" font-size="10" fill="#8a95a3">' + v.toFixed(2) + ' · ' + n.minutes + 'min</text>' +
        '<rect x="' + (p.x + 94) + '" y="' + (p.y + 10) + '" width="28" height="4" rx="2" fill="#e2e6eb"/>' +
        '<rect x="' + (p.x + 94) + '" y="' + (p.y + 10) + '" width="' + (28 * v).toFixed(1) + '" height="4" rx="2" fill="' + c + '"/>' +
        '</g>');
    });
    h.push('</svg>');
    return h.join('');
  }

  function renderPath() {
    if (!state.plan) Engine.recomputePlan(state);
    var plan = state.plan;
    var m = Engine.decayedMastery(state, Date.now());
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Step 02 · Knowledge Graph</div><h1>依赖图驱动的动态路径</h1>' +
      '<p class="lead">路径不是预设的：它基于当前掌握度、依赖关系和剩余时间实时计算。已掌握的节点直接跳过；前置薄弱的节点会被延后或标记为断层。</p></div>');
    h.push('<div class="stat-grid">' +
      '<div class="stat"><div class="stat-label">待学节点</div><div class="stat-value">' + plan.steps.length + '</div><div class="stat-note">共 ' + D.knowledgePoints.length + ' 个知识点</div></div>' +
      '<div class="stat"><div class="stat-label">跳过重复</div><div class="stat-value">' + plan.skipped.length + '</div><div class="stat-note">节省 ' + plan.context.skippedMinutes + ' 分钟</div></div>' +
      '<div class="stat"><div class="stat-label">预计时长</div><div class="stat-value">' + (plan.totalMinutes / 60).toFixed(1) + 'h</div><div class="stat-note">预算 ' + state.deadlineHours + 'h</div></div>' +
      '<div class="stat"><div class="stat-label">断层风险</div><div class="stat-value" style="color:' + (plan.gaps.length ? 'var(--red)' : 'var(--green)') + '">' + plan.gaps.length + '</div><div class="stat-note">伪掌握 + 连锁阻塞</div></div>' +
      '</div>');
    h.push('<div class="card"><div class="card-head"><h2>知识依赖图谱</h2><span class="small muted">点击节点进入学习与验证</span></div>' +
      '<div class="graph-wrap">' + graphSVG(m) + '</div>' +
      '<div class="row" style="margin-top:11px"><span class="tag green">已掌握 ≥0.85</span><span class="tag blue">基本掌握 ≥0.75</span><span class="tag amber">部分掌握</span><span class="tag red">薄弱</span></div></div>');

    h.push('<div class="card"><div class="card-head"><h2>本轮学习路径</h2><span class="small ' + (plan.feasible ? 'muted' : 'over-budget') + '">' +
      (plan.feasible ? '在时间预算内' : '超出时间预算') + '</span></div>');
    h.push('<div class="progress ' + (plan.feasible ? 'green' : 'amber') + '" style="margin-bottom:14px"><i style="width:' +
      Math.min(100, plan.totalMinutes / Math.max(1, plan.budgetMinutes) * 100).toFixed(0) + '%"></i></div>');
    h.push('<div class="step-list">');
    plan.steps.forEach(function (s, i) {
      var done = state.completed.indexOf(s.id) !== -1;
      h.push('<div class="step ' + (i === 0 ? 'active' : '') + ' ' + (done ? 'done' : '') + '">' +
        '<div class="step-num">' + (i + 1) + '</div>' +
        '<div><div class="step-name">' + esc(s.name) + ' ' + tagFor(s.pL) + '</div>' +
        '<div class="step-reason">' + esc(s.reason) + ' · 优先级 ' + s.score.toFixed(2) + '</div></div>' +
        '<div class="step-meta">' + s.minutes + ' min<br><span class="muted">累计 ' + (s.cumMinutes / 60).toFixed(1) + 'h</span>' +
        (s.overBudget ? '<br><span class="over-budget">超预算</span>' : '') + '</div></div>');
    });
    h.push('</div>');
    if (plan.skipped.length) {
      h.push('<div class="divider"></div><h3>跳过（避免重复学习）</h3><div class="row">' +
        plan.skipped.map(function (s) { return '<span class="tag green">' + esc(s.name) + ' ' + s.pL.toFixed(2) + '</span>'; }).join('') + '</div>');
    }
    h.push('</div>');

    h.push('<div class="card"><div class="card-head"><h2>知识断层检测</h2><span class="small muted">' + (plan.gaps.length ? '需要干预' : '未发现') + '</span></div>');
    if (!plan.gaps.length) h.push('<div class="empty"><b>没有检测到断层</b>依赖关系与掌握度一致。</div>');
    else {
      h.push('<div class="stack">');
      plan.gaps.forEach(function (g) {
        h.push('<div class="insight ' + (g.type === 'pseudo-mastery' ? 'risk' : 'warn') + '"><b>' +
          (g.type === 'pseudo-mastery' ? '伪掌握' : '前置阻塞') + '</b> · ' + esc(g.message) + '</div>');
      });
      h.push('</div>');
    }
    h.push('</div>');
    h.push('<button class="btn primary" data-action="goto" data-stage="learn">开始按路径学习 →</button>');
    main.innerHTML = h.join('');
  }

  /* ---------------- 学习与验证 ---------------- */

  function ensureActive() {
    if (activeLearnId && D.getNode(activeLearnId)) return;
    var plan = state.plan;
    var candidates = plan && plan.steps.length ? plan.steps.map(function (s) { return s.id; }) : D.knowledgePoints.map(function (n) { return n.id; });
    activeLearnId = candidates.filter(function (id) { return state.completed.indexOf(id) === -1; })[0] || candidates[0];
  }

  function renderLearn() {
    if (!state.plan) Engine.recomputePlan(state);
    ensureActive();
    var node = D.getNode(activeLearnId);
    var m = Engine.decayedMastery(state, Date.now());
    var order = state.plan.steps.map(function (s) { return s.id; });
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Step 03 · Learn & Verify</div><h1>学完即验证，验证后重规划</h1>' +
      '<p class="lead">阅读带引用的材料后，用编程、解释或实操任务验证。验证结果立刻更新 Bayesian 知识状态，并重新计算后续路径。</p></div>');
    h.push('<div class="split">');
    h.push('<div class="card tight"><div class="section-label">路径节点</div><div class="pick-list">');
    order.forEach(function (id, i) {
      var n = D.getNode(id);
      var done = state.completed.indexOf(id) !== -1;
      h.push('<button class="pick ' + (id === activeLearnId ? 'active' : '') + '" data-action="pick-node" data-id="' + id + '">' +
        '<span class="step-num">' + (i + 1) + '</span><span style="flex:1">' + esc(n.short) + '</span>' +
        '<span class="pick-bar"><i style="width:' + ((m[id] || 0) * 100).toFixed(0) + '%;background:' + colorFor(m[id] || 0) + '"></i></span>' +
        (done ? '<span class="tag green">✓</span>' : '') + '</button>');
    });
    h.push('</div><div class="divider"></div><button class="btn sm" data-action="goto" data-stage="path">查看完整路径</button></div>');

    h.push('<div>');
    h.push('<div class="card"><div class="card-head"><div><h2 style="margin-bottom:2px">' + esc(node.name) + '</h2>' +
      '<span class="small muted">依赖：' + (node.deps.length ? esc(node.deps.map(function (d) { return D.getNode(d).short; }).join('、')) : '无') +
      ' · 预计 ' + node.minutes + ' 分钟</span></div>' + tagFor(m[node.id] || 0) + '</div>' +
      '<p class="lead">' + esc(node.desc) + '</p><div class="divider"></div>' +
      '<h3>学习目标</h3><ul class="obj-list">' + node.objectives.map(function (o) { return '<li>' + esc(o) + '</li>'; }).join('') + '</ul>');
    node.materials.forEach(function (mat) {
      h.push('<div class="divider"></div><h3>' + esc(mat.title) + '</h3><div class="material">' + esc(mat.content) + '</div>' +
        '<div class="cite-list">' + mat.citations.map(function (c, i) {
          return '<a class="cite" href="' + esc(c.url) + '" target="_blank" rel="noopener">[' + (i + 1) + '] ' + esc(c.label) + ' ↗</a>';
        }).join('') + '</div>');
    });

    var aiMat = state.aiMaterials && state.aiMaterials[node.id];
    if (aiMat && aiMat.content) {
      h.push('<div class="divider"></div><h3>个性化讲解 <span class="tag purple">AI 生成</span></h3>' +
        '<div class="ai-material">' + esc(aiMat.content) + '</div>');
      if (aiMat.sources && aiMat.sources.length) {
        h.push('<div class="cite-list">' + aiMat.sources.map(function (s) {
          return '<span class="cite">' + esc(s.label) + (s.note ? ' · ' + esc(s.note) : '') + '</span>';
        }).join('') + '</div>');
      }
      if (aiMat.note) h.push('<div class="small muted">' + esc(aiMat.note) + '</div>');
    }
    h.push('<div class="divider"></div><div class="row"><button class="btn sm" data-action="generate-material">' +
      (aiMat ? '重新生成讲解' : '生成个性化讲解') + '</button>' +
      '<span class="small muted" id="aiServiceHint">' +
      (AI && AI.isReady() ? 'DeepSeek 代理已就绪' : '需启动本地 AI 代理') + '</span></div>' +
      '<div id="aiMaterialBox"></div>');
    h.push('<div class="divider"></div><h3>追问材料 · 检索问答</h3>' +
      '<div class="row"><input class="ai-input" id="ragQuestion" placeholder="针对本节点提问，例如：为什么前置薄弱会卡住路径？">' +
      '<button class="btn sm" data-action="rag-ask">提问</button></div><div id="ragAnswerBox"></div>');
    h.push('</div>');

    var task = node.verify[0];
    h.push('<div class="card"><div class="card-head"><h2>验证任务 · ' + esc(task.title) + '</h2><span class="tag purple">' +
      (task.type === 'code' ? '编程任务' : task.type === 'explain' ? '解释题' : '实际操作') + '</span></div>' +
      '<p class="small muted" style="margin-top:-4px">' + esc(task.prompt) + '</p>');
    if (task.type === 'code') {
      var code = draft.code[task.id] == null ? task.starter : draft.code[task.id];
      h.push('<textarea class="editor" id="codeEditor" spellcheck="false">' + esc(code) + '</textarea>');
      h.push('<div class="row" style="margin-top:10px"><button class="btn sm" data-action="run-code">运行测试</button>' +
        '<button class="btn sm primary" data-action="submit-code">提交验证</button>' +
        '<span class="small muted">测试通过后方可提交；沙箱为原型级隔离执行环境。</span></div>');
      h.push('<div id="testOutput"></div>');
    } else if (task.type === 'explain') {
      var txt = draft.explain[task.id] || '';
      h.push('<textarea class="textarea" id="explainEditor" placeholder="用自己的话回答...">' + esc(txt) + '</textarea>');
      h.push('<div class="divider"></div><h3>评分量规（' + (AI && AI.isReady() ? 'AI 语义评分' : '关键词覆盖 ≥60% 通过') + '）</h3>');
      task.rubric.forEach(function (r) {
        var hit = txt.toLowerCase().indexOf(r.keyword.toLowerCase()) !== -1;
        h.push('<div class="rubric-row"><span>' + esc(r.hint) + '</span><span class="score-pill ' + (hit ? 'hit' : '') + '">' +
          (hit ? '已覆盖' : '未覆盖') + ' ×' + r.weight + '</span></div>');
      });
      h.push('<div class="row" style="margin-top:10px"><button class="btn sm primary" id="btnSubmitExplain" data-action="submit-explain">提交验证</button></div><div id="aiFeedback"></div>');
    } else {
      var checked = draft.practical[task.id] || [];
      h.push('<div class="check-list">');
      task.checklist.forEach(function (c, i) {
        h.push('<label class="check ' + (checked.indexOf(i) !== -1 ? 'checked' : '') + '"><input type="checkbox" data-practical="' + i + '" ' +
          (checked.indexOf(i) !== -1 ? 'checked' : '') + '><span>' + esc(c.text) + '</span></label>');
      });
      h.push('</div><div class="row" style="margin-top:10px"><button class="btn sm primary" data-action="submit-practical">提交验证</button>' +
        '<span class="small muted" id="practicalCount">' + checked.length + '/' + task.checklist.length + ' 已完成</span></div>');
    }
    h.push('<div id="verifyResult"></div></div>');

    if (state.completed.indexOf(node.id) !== -1) {
      var nextId = order.filter(function (id) { return state.completed.indexOf(id) === -1; })[0];
      if (nextId) h.push('<button class="btn primary" data-action="pick-node" data-id="' + nextId + '">下一推荐：' + esc(D.getNode(nextId).short) + ' →</button>');
      else h.push('<div class="result-box ok">本路径全部节点已通过验证。可进入间隔复习检验长期保持率。</div>');
    }
    h.push('</div></div>');
    main.innerHTML = h.join('');
  }

  /* ---------------- 沙箱执行 ---------------- */

  /* 生成不可预测的随机 token：阻止其他窗口/脚本伪造 RESULT 消息冒充沙箱。 */
  function randomToken() {
    var arr = new Uint32Array(2);
    if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(arr);
    else { arr[0] = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
           arr[1] = Math.floor(Math.random() * 0xffffffff) >>> 0; }
    return arr[0].toString(36) + '-' + arr[1].toString(36);
  }

  function runSandbox(code, entry, tests, cb) {
    var iframe = document.getElementById('sandbox');
    // 保留自增序号用于诊断，但鉴权只用不可预测的随机 token。
    sandboxToken += 1;
    var token = randomToken();
    var targetOrigin = location.origin === 'null' ? '*' : location.origin;
    function done(results) {
      if (sandboxHandler) { window.removeEventListener('message', sandboxHandler); sandboxHandler = null; }
      sandboxHandler = null;
      cb(results);
    }
    sandboxHandler = function (e) {
      if (!e.data || e.data.type !== 'RESULT' || e.data.token !== token) return;
      // 只接受来自本沙箱 iframe（srcdoc 的 origin 为 "null"）的消息。
      if (e.source !== iframe.contentWindow || e.origin !== 'null') return;
      done(e.data.results);
    };
    window.addEventListener('message', sandboxHandler);
    var runner = '<!DOCTYPE html><html><body><script>' +
      'window.addEventListener("message",function(e){var d=e.data||{};if(d.type!=="RUN")return;' +
      'var results=[];try{var factory=new Function(d.code+"\\n;return "+d.entry+";");var fn=factory();' +
      'if(typeof fn!=="function")throw new Error("入口不是函数");' +
      'for(var i=0;i<d.tests.length;i++){var t=d.tests[i];try{var got=fn.apply(null,t.input);' +
      'results.push({name:t.name,passed:JSON.stringify(got)===JSON.stringify(t.expected),got:got,expected:t.expected});}' +
      'catch(err){results.push({name:t.name,passed:false,error:String(err)});}}}' +
      'catch(err){results.push({name:"编译/定义失败",passed:false,error:String(err)});}' +
      'parent.postMessage({type:"RESULT",token:d.token,results:results},d.targetOrigin);});' +
      '<\/script></body></html>';
    iframe.onload = function () {
      iframe.contentWindow.postMessage(
        { type: 'RUN', code: code, entry: entry, tests: tests, token: token, targetOrigin: targetOrigin },
        '*');  // srcdoc + sandbox 下 iframe 的 origin 为 "null"，只能用 '*' 投递。
    };
    iframe.srcdoc = runner;
    setTimeout(function () {
      if (sandboxHandler) done([{ name: '执行超时', passed: false, error: '代码运行超过 2.5 秒，可能存在死循环' }]);
    }, 2500);
  }

  function renderTestOutput(results) {
    var box = document.getElementById('testOutput');
    if (!box || !results) return;
    var allPass = results.every(function (r) { return r.passed; });
    var h = ['<div class="result-box ' + (allPass ? 'ok' : 'no') + '" style="margin-top:10px"><b>' +
      (allPass ? '全部测试通过' : '测试未通过') + '</b> (' + results.filter(function (r) { return r.passed; }).length + '/' + results.length + ')'];
    results.forEach(function (r) {
      h.push('<div class="test-row"><span>' + esc(r.name) + '</span><span class="' + (r.passed ? 'pass' : 'fail') + '">' +
        (r.passed ? 'PASS' : 'FAIL' + (r.error ? ' · ' + esc(r.error) : '')) + '</span></div>');
    });
    h.push('</div>');
    box.innerHTML = h.join('');
    return allPass;
  }

  /* ---------------- 复习 ---------------- */

  function renderReview() {
    var m = Engine.decayedMastery(state, Date.now());
    var queue = Scheduler.buildReviewQueue(state.reviews, m, Date.now(), 8);
    var wrong = Scheduler.wrongBook(state.reviews, D.knowledgePoints);
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Step 04 · Spaced Repetition</div><h1>把错题变成长期记忆</h1>' +
      '<p class="lead">复习间隔由 SM-2 变体计算，并按当前掌握度调节：掌握度低时缩短间隔，答错则重置。风险分综合考虑遗忘曲线、薄弱度和错题次数。</p></div>');
    h.push('<div class="stat-grid">' +
      '<div class="stat"><div class="stat-label">待复习</div><div class="stat-value">' + queue.filter(function (q) { return q.due; }).length + '</div><div class="stat-note">已到期节点</div></div>' +
      '<div class="stat"><div class="stat-label">错题节点</div><div class="stat-value">' + wrong.length + '</div><div class="stat-note">至少一次答错</div></div>' +
      '<div class="stat"><div class="stat-label">平均保持概率</div><div class="stat-value">' +
      (queue.length ? pct(queue.reduce(function (s, q) { return s + q.retention; }, 0) / queue.length) : '—') + '</div><div class="stat-note">半衰期模型估计</div></div>' +
      '</div>');
    h.push('<div class="card"><div class="card-head"><h2>复习队列</h2><span class="small muted">按到期与风险排序</span></div>');
    if (!queue.length) h.push('<div class="empty"><b>暂无复习记录</b>完成验证后会自动生成复习计划。</div>');
    queue.forEach(function (q) {
      var n = D.getNode(q.id);
      h.push('<div class="review-card"><div class="spread"><div><b>' + esc(n ? n.name : q.id) + '</b> ' + tagFor(q.mastery) +
        '</div><span class="small muted">间隔 ' + q.record.intervalDays + ' 天 · ' + (q.due ? '已到期 ' + q.overdueDays.toFixed(1) + ' 天' : '未到期') + '</span></div>' +
        '<div class="risk-meter"><i style="width:' + (q.risk * 100).toFixed(0) + '%"></i></div>' +
        '<div class="spread" style="margin-top:9px"><span class="small muted">复习风险 ' + pct(q.risk) + ' · 保持概率 ' + pct(q.retention) + '</span>' +
        '<span class="row"><button class="btn sm" data-action="review" data-id="' + q.id + '" data-correct="0">没记住</button>' +
        '<button class="btn sm primary" data-action="review" data-id="' + q.id + '" data-correct="1">记得</button></span></div></div>');
    });
    h.push('</div>');
    h.push('<div class="card"><div class="card-head"><h2>错题本</h2><span class="small muted">长期保留，不因掌握度上升而删除</span></div>');
    if (!wrong.length) h.push('<div class="empty">暂无错题记录。</div>');
    else h.push('<table class="table"><thead><tr><th>知识点</th><th>答错次数</th><th>下次复习</th></tr></thead><tbody>' +
      wrong.map(function (w) {
        return '<tr><td>' + esc(w.name) + '</td><td class="num">' + w.wrongCount + ' 次 / ' + w.lapses + ' 次重置</td><td>' +
          new Date(w.dueAt).toLocaleDateString('zh-CN') + '</td></tr>';
      }).join('') + '</tbody></table>');
    h.push('</div>');
    h.push('<div class="card"><div class="card-head"><h2>BKT 参数拟合</h2>' +
      '<button class="btn sm" data-action="fit">用当前观测拟合</button></div>');
    if (!state.fitted) h.push('<p class="small muted">至少需要两个知识点各 2 次以上观测。拟合使用坐标上升最小化对数损失。</p>');
    else {
      h.push('<p class="small muted">观测样本 ' + state.fitted.observations + ' 条，拟合后对数损失 <b>' + state.fitted.logLoss.toFixed(4) + '</b>。</p>');
      h.push('<table class="table"><thead><tr><th>参数</th><th>默认值</th><th>拟合值</th></tr></thead><tbody>' +
        ['pInit', 'pTrans', 'pSlip', 'pGuess', 'pForget'].map(function (k) {
          return '<tr><td class="mono">' + k + '</td><td class="num">' + D.defaults.bkt[k].toFixed(3) +
            '</td><td class="num">' + state.fitted.params[k].toFixed(3) + '</td></tr>';
        }).join('') + '</tbody></table>');
    }
    h.push('</div>');
    main.innerHTML = h.join('');
  }

  /* ---------------- 评估 ---------------- */

  function renderEval() {
    var report = Engine.getReport(state);
    var mp = report.masteryPrediction;
    var h = [];
    h.push('<div class="page-head"><div class="eyebrow">Step 05 · Evaluation</div><h1>学习效果自动评估</h1>' +
      '<p class="lead">五个指标对应研究问题：掌握度预测是否可信、任务是否真的通过、时间是否可控、是否避免了重复学习、知识是否保持。</p></div>');
    h.push('<div class="notice">当前为原型内演示数据。预测准确率需要足够样本才稳定，正式实验建议每个知识点至少 10 次观测、并保留独立测试集。</div>');
    h.push('<div class="metric-grid">' +
      metric('掌握度预测准确率', Metrics.formatPercent(mp.accuracy), mp.samples + ' 条观测预测') +
      metric('预测 AUC', Metrics.formatNumber(mp.auc, 3), '区分答对与答错的排序能力') +
      metric('对数损失 LogLoss', Metrics.formatNumber(mp.logLoss, 3), '越小越好；Brier ' + Metrics.formatNumber(mp.brierScore, 3)) +
      metric('任务通过率', Metrics.formatPercent(report.taskPassRate), report.sampleSize.attempts + ' 次验证尝试') +
      metric('实际学习时间', report.learningTime.actualMinutes + ' min', '计划 ' + report.learningTime.plannedMinutes + ' min · 偏差 ' +
        (report.learningTime.deviation == null ? '—' : pct(report.learningTime.deviation))) +
      metric('重复学习比例', Metrics.formatPercent(report.repetition.ratio),
        report.repetition.source === 'attempts'
          ? (report.repetition.repeatedAttempts + ' / ' + report.repetition.totalAttempts + ' 次验证属于已掌握节点的重复学习')
          : (report.repetition.repeatedNodes + ' / ' + report.repetition.uniqueNodes + ' 个节点被重复')) +
      metric('知识保持率', Metrics.formatPercent(report.retention), report.sampleSize.reviews + ' 次间隔复习') +
      '</div>');

    h.push('<div class="card" style="margin-top:16px"><div class="card-head"><h2>知识点掌握明细</h2>' +
      '<span class="small muted">掌握度按遗忘曲线折减后的当前值</span></div>');
    var m = Engine.decayedMastery(state, Date.now());
    h.push('<table class="table"><thead><tr><th>知识点</th><th>当前掌握度</th><th>观测次数</th><th>最近验证</th><th>下次复习</th></tr></thead><tbody>');
    D.knowledgePoints.forEach(function (n) {
      var hist = state.history[n.id] || [];
      var last = hist.length ? hist[hist.length - 1] : null;
      h.push('<tr><td>' + esc(n.name) + '</td><td class="num">' + (m[n.id] || 0).toFixed(3) + ' ' + tagFor(m[n.id] || 0) + '</td>' +
        '<td class="num">' + hist.length + '</td><td>' + (last ? (last.correct ? '通过' : '未通过') + ' · ' + esc(last.type) : '—') + '</td>' +
        '<td>' + (state.reviews[n.id] && state.reviews[n.id].dueAt ? new Date(state.reviews[n.id].dueAt).toLocaleDateString('zh-CN') : '—') + '</td></tr>');
    });
    h.push('</tbody></table></div>');
    h.push('<div class="row"><button class="btn" data-action="goto" data-stage="review">去做间隔复习</button>' +
      '<button class="btn" data-action="export">下载 JSON 报告</button></div>');
    main.innerHTML = h.join('');
  }

  function metric(name, value, desc) {
    return '<div class="metric"><div class="metric-name">' + esc(name) + '</div><div class="metric-value">' + esc(value) +
      '</div><div class="metric-desc">' + esc(desc) + '</div></div>';
  }

  /* ---------------- 事件 ---------------- */

  function exportReport() {
    var payload = { exportedAt: new Date().toISOString(), goal: '两天内掌握 Agent 开发',
      deadlineHours: state.deadlineHours, bktParams: state.bktParams, mastery: Engine.decayedMastery(state, Date.now()),
      plan: state.plan, attempts: state.attempts, predictions: state.predictions, reviews: state.reviews,
      report: Engine.getReport(state) };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'skillpath-report-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function handleAction(action, elm) {
    var id = elm.getAttribute('data-id');
    if (action === 'goto') return setStage(elm.getAttribute('data-stage'));
    if (action === 'logout') return logout();
    if (action === 'save-goal') {
      var title = document.getElementById('settingGoalTitle').value.trim();
      var hours = Math.max(2, Math.min(720, Number(document.getElementById('settingDeadline').value) || 48));
      state.goalTitle = title || '两天内掌握 Agent 开发';
      state.deadlineHours = hours;
      document.getElementById('deadlineHours').value = hours;
      Engine.recomputePlan(state);
      persist(); renderSettings();
      return;
    }
    if (action === 'save-profile') {
      var name = document.getElementById('settingName').value.trim();
      var updated = Auth.updateProfile(currentUser.id, { name: name });
      if (updated) {
        currentUser = updated;
        document.getElementById('userName').textContent = updated.name;
        document.getElementById('userAvatar').textContent = updated.name.slice(0, 1);
        persist(); renderSettings();
      }
      return;
    }
    if (action === 'clear-progress') {
      if (!confirm('将清除当前账号的全部诊断、验证与复习记录。确定继续？')) return;
      state = Engine.reset(null, Auth.stateKey(currentUser));
      activeLearnId = null; lastTestResults = null;
      draft = { code: {}, practical: {}, explain: {} };
      Engine.save(state, null, Auth.stateKey(currentUser));
      return setStage('home');
    }
    if (action === 'finish-diagnostic') {
      Engine.recomputePlan(state);
      return setStage('path');
    }
    if (action === 'demo-seed') {
      var seed = { 'python-api': 0.92, 'llm-core': 0.90, 'prompting': 0.88, rag: 0.90,
        memory: 0.30, 'tool-calling': 0.35, 'agent-loop': 0.18, mcp: 0.12,
        'eval-observability': 0.10, 'safety-guardrails': 0.08, 'multi-agent': 0.05 };
      var now = Date.now();
      D.knowledgePoints.forEach(function (n) {
        var p = seed[n.id] || 0.1;
        state.mastery[n.id] = p;
        state.lastSeen[n.id] = now;
        state.diagnostic[n.id] = { choice: p >= D.defaults.masteryThreshold ? n.diagnostic[0].answer : (n.diagnostic[0].answer + 1) % n.diagnostic[0].options.length, correct: p >= D.defaults.masteryThreshold, time: now };
        state.history[n.id] = [];
      });
      state.attempts = [];
      state.predictions = [];
      state.completed = [];
      state.reviews = {};
      state.sessions = [];
      activeLearnId = null;
      Engine.recomputePlan(state);
      persist();
      return setStage('path');
    }
    if (action === 'diagnostic-submit') {
      var card = elm.closest('.q-card');
      var chosen = card.querySelector('input[type=radio]:checked');
      if (!chosen) { alert('请先选择一个答案'); return; }
      var res = Engine.submitDiagnostic(state, id, Number(chosen.value), Date.now());
      persist(); renderDiagnostic();
      if (!res.correct) {
        var box = card.querySelector('.q-feedback');
        if (box) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }
    if (action === 'graph-node' || action === 'pick-node') {
      if (activeLearnId !== id) lastTestResults = null;
      activeLearnId = id;
      Engine.startNode(state, id, Date.now());
      return setStage('learn');
    }
    if (action === 'run-code') {
      var node = D.getNode(activeLearnId);
      var task = node.verify[0];
      var code = document.getElementById('codeEditor').value;
      draft.code[task.id] = code;
      lastTestResults = null;
      document.getElementById('testOutput').innerHTML = '<div class="small muted">测试中…</div>';
      runSandbox(code, task.entry, task.tests, function (results) {
        lastTestResults = results;
        renderTestOutput(results);
      });
      return;
    }
    if (action === 'submit-code') {
      var node2 = D.getNode(activeLearnId);
      var task2 = node2.verify[0];
      var before = state.mastery[node2.id] || 0;
      var passed = !!(lastTestResults && lastTestResults.every(function (r) { return r.passed; }));
      var res2 = Engine.submitVerification(state, node2.id, { passed: passed, type: 'code', taskId: task2.id }, Date.now());
      persist(); renderLearn();
      document.getElementById('verifyResult').innerHTML = '<div class="result-box ' + (passed ? 'ok' : 'no') + '"><b>' +
        (passed ? '验证通过' : '验证未通过') + '</b> · 掌握度 ' + before.toFixed(2) + ' → ' + res2.pL.toFixed(2) +
        '。路径已根据最新知识状态重算。</div>';
      return;
    }
    if (action === 'submit-explain') {
      var node3 = D.getNode(activeLearnId);
      var task3 = node3.verify[0];
      var text = document.getElementById('explainEditor').value;
      draft.explain[task3.id] = text;
      var totalW = task3.rubric.reduce(function (s, r) { return s + r.weight; }, 0);
      var hitW = task3.rubric.reduce(function (s, r) {
        return s + (text.toLowerCase().indexOf(r.keyword.toLowerCase()) !== -1 ? r.weight : 0);
      }, 0);
      var localRatio = totalW ? hitW / totalW : 0;
      var localResult = { source: 'local', score: localRatio, passed: localRatio >= 0.6, feedback: '' };
      var before3 = state.mastery[node3.id] || 0;

      function finishExplain(result) {
        var ratio = Math.max(0, Math.min(1, Number(result.score) || 0));
        var pass = !!result.passed;
        var detail = { coverage: ratio, source: result.source || 'local' };
        if (result.feedback) detail.feedback = result.feedback;
        var res3 = Engine.submitVerification(state, node3.id, {
          passed: pass, type: 'explain', taskId: task3.id, detail: detail
        }, Date.now());
        persist(); renderLearn();
        var box = document.getElementById('verifyResult');
        if (!box) return;
        var label = (result.source === 'ai' ? 'AI 语义评分 ' : '量规覆盖 ') + pct(ratio);
        var html = '<div class="result-box ' + (pass ? 'ok' : 'no') + '"><b>' + label + '</b> · ' +
          (pass ? '验证通过' : '未达 60% 通过线') + ' · 掌握度 ' + before3.toFixed(2) + ' → ' + res3.pL.toFixed(2) + '</div>';
        if (result.feedback) html += '<div class="ai-feedback"><b>AI 反馈：</b>' + esc(result.feedback) + '</div>';
        box.innerHTML = html;
      }

      if (AI && AI.isReady()) {
        var btn = document.getElementById('btnSubmitExplain');
        if (btn) { btn.disabled = true; btn.textContent = 'AI 评分中…'; }
        var fb = document.getElementById('aiFeedback');
        if (fb) fb.textContent = '正在按量规进行语义评分…';
        AI.scoreExplain({
          prompt: task3.prompt, rubric: task3.rubric, answer: text,
          nodeId: node3.id, taskId: task3.id
        }).then(function (r) {
          finishExplain(r && typeof r.score === 'number' ? {
            source: 'ai', score: r.score,
            passed: typeof r.passed === 'boolean' ? r.passed : r.score >= 0.6,
            feedback: r.feedback || ''
          } : localResult);
        }, function () { finishExplain(localResult); });
      } else {
        finishExplain(localResult);
      }
      return;
    }
    if (action === 'submit-practical') {
      var node4 = D.getNode(activeLearnId);
      var task4 = node4.verify[0];
      var checked = draft.practical[task4.id] || [];
      var pass4 = checked.length === task4.checklist.length;
      var before4 = state.mastery[node4.id] || 0;
      var res4 = Engine.submitVerification(state, node4.id, { passed: pass4, type: 'practical', taskId: task4.id }, Date.now());
      persist(); renderLearn();
      document.getElementById('verifyResult').innerHTML = '<div class="result-box ' + (pass4 ? 'ok' : 'no') + '"><b>' +
        (pass4 ? '实操清单已完成' : '清单未完成（' + checked.length + '/' + task4.checklist.length + '）') +
        '</b> · 掌握度 ' + before4.toFixed(2) + ' → ' + res4.pL.toFixed(2) + '</div>';
      return;
    }
    if (action === 'generate-material') {
      if (!AI || !AI.isReady()) {
        var hint = document.getElementById('aiServiceHint');
        if (hint) hint.textContent = '未连接：请启动 node server/index.js 并配置 Key';
        return;
      }
      var node5 = D.getNode(activeLearnId);
      var mm = Engine.decayedMastery(state, Date.now());
      var weak = node5.deps.filter(function (d) {
        return (mm[d] || 0) < D.defaults.masteryThreshold;
      }).map(function (d) { return D.getNode(d).short; });
      var box5 = document.getElementById('aiMaterialBox');
      if (box5) box5.innerHTML = '<div class="small muted">正在生成个性化讲解…</div>';
      AI.generateMaterial({
        node: { id: node5.id, name: node5.name, desc: node5.desc, objectives: node5.objectives },
        mastery: mm[node5.id] || 0,
        weakDeps: weak
      }).then(function (r) {
        if (!r || !r.content) {
          if (box5) box5.innerHTML = '<div class="small muted">生成失败，请检查代理服务后重试。</div>';
          return;
        }
        state.aiMaterials = state.aiMaterials || {};
        state.aiMaterials[node5.id] = r;
        persist(); renderLearn();
      });
      return;
    }
    if (action === 'rag-ask') {
      var answerBox = document.getElementById('ragAnswerBox');
      if (!AI || !AI.isReady()) {
        if (answerBox) answerBox.innerHTML = '<div class="small muted">未连接本地 AI 代理，检索问答不可用。</div>';
        return;
      }
      var question = document.getElementById('ragQuestion').value.trim();
      if (!question) return;
      if (answerBox) answerBox.innerHTML = '<div class="small muted">正在检索资料并生成回答…</div>';
      AI.ragQuery({ question: question, nodeId: activeLearnId, topK: 3 }).then(function (r) {
        if (!answerBox) return;
        if (!r || !r.answer) {
          answerBox.innerHTML = '<div class="small muted">检索失败，请稍后重试。</div>';
          return;
        }
        var html = '<div class="ai-material">' + esc(r.answer) + '</div>';
        if (r.sources && r.sources.length) {
          html += '<div class="cite-list">' + r.sources.map(function (s) {
            return '<a class="cite" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.label) + ' ↗</a>';
          }).join('') + '</div>';
        }
        answerBox.innerHTML = html;
      });
      return;
    }
    if (action === 'save-ai-endpoint') {
      var ep = document.getElementById('aiEndpoint').value.trim();
      AI.setEndpoint(ep);
      AI.check(true).then(updateAiStatus);
      return;
    }
    if (action === 'review') {
      var correct = elm.getAttribute('data-correct') === '1';
      var r = Engine.submitReview(state, id, correct, Date.now());
      persist(); renderReview();
      var box = document.querySelector('.review-card [data-id="' + id + '"]');
      if (box) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    if (action === 'fit') {
      var f = Engine.fitParameters(state);
      if (!f) alert('观测样本不足：至少需要两个知识点各 2 次以上观测。');
      persist(); renderReview();
      return;
    }
    if (action === 'export') return exportReport();
  }

  function bind() {
    document.getElementById('navList').addEventListener('click', function (e) {
      var b = e.target.closest('.nav-item');
      if (b) setStage(b.getAttribute('data-stage'));
    });
    main.addEventListener('click', function (e) {
      var t = e.target.closest('[data-action]');
      if (t) handleAction(t.getAttribute('data-action'), t);
    });
    main.addEventListener('change', function (e) {
      var cb = e.target;
      if (cb.hasAttribute && cb.hasAttribute('data-practical')) {
        var task = D.getNode(activeLearnId).verify[0];
        var list = draft.practical[task.id] || (draft.practical[task.id] = []);
        var i = Number(cb.getAttribute('data-practical'));
        if (cb.checked && list.indexOf(i) === -1) list.push(i);
        if (!cb.checked) list = draft.practical[task.id] = list.filter(function (x) { return x !== i; });
        cb.closest('.check').classList.toggle('checked', cb.checked);
        var note = document.getElementById('practicalCount');
        if (note) note.textContent = list.length + '/' + task.checklist.length + ' 已完成';
      }
    });

    var menu = document.getElementById('userMenu');
    document.getElementById('userChip').addEventListener('click', function (e) {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
    });
    menu.addEventListener('click', function (e) {
      var b = e.target.closest('[data-action]');
      if (!b) return;
      menu.hidden = true;
      handleAction(b.getAttribute('data-action'), b);
    });
    document.addEventListener('click', function (e) {
      if (!menu.hidden && !e.target.closest('.user-area')) menu.hidden = true;
    });

    ['btnLandingLogin', 'btnLandingStart', 'btnLandingStart2', 'btnLandingStart3'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', function () {
        setAuthMode(currentUser ? 'login' : 'register');
        showRoute('auth');
      });
    });
    ['btnLandingDemo', 'btnLandingDemo2'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', enterDemo);
    });
    document.getElementById('btnAuthBack').addEventListener('click', function () { showRoute('landing'); });
    Array.prototype.forEach.call(document.querySelectorAll('.auth-tab'), function (b) {
      b.addEventListener('click', function () { setAuthMode(b.getAttribute('data-auth-mode')); });
    });
    document.getElementById('authForm').addEventListener('submit', function (e) { e.preventDefault(); submitAuth(); });
    document.getElementById('btnAuthDemo').addEventListener('click', enterDemo);
    ['authEmail', 'authPassword', 'authName', 'authPassword2'].forEach(function (id) {
      document.getElementById(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submitAuth(); } });
    });

    var dl = document.getElementById('deadlineHours');
    dl.value = state.deadlineHours;
    dl.addEventListener('change', function () {
      var v = Math.max(2, Math.min(720, Number(dl.value) || 48));
      state.deadlineHours = v; dl.value = v;
      Engine.recomputePlan(state); persist(); render();
    });
    document.getElementById('btnReplan').addEventListener('click', function () {
      Engine.recomputePlan(state); persist(); render();
    });
    document.getElementById('btnExport').addEventListener('click', exportReport);
  }

  bind();
  if (currentUser) {
    document.getElementById('userAvatar').textContent = (currentUser.name || '学').slice(0, 1);
    document.getElementById('userName').textContent = currentUser.name;
    document.getElementById('landingView').hidden = true;
    document.getElementById('appShell').hidden = false;
    if (!state.plan) Engine.recomputePlan(state);
  }
  render();
  if (currentUser && AI) AI.check().then(updateAiStatus);
})();
