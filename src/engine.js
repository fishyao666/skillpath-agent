/* SkillPath - 状态引擎：串联诊断、BKT 更新、路径重规划、复习与评测
 * 全局命名空间：window.SkillPathEngine
 */
(function (global) {
  'use strict';

  var D = global.SkillPathData;
  var BKT = global.SkillPathBKT;
  var Planner = global.SkillPathPlanner;
  var Scheduler = global.SkillPathScheduler;
  var Metrics = global.SkillPathMetrics;
  var KEY = 'skillpath.state.v1';

  function defaults() {
    return {
      version: 1,
      stage: 'home',
      goalTitle: '两天内掌握 Agent 开发',
      deadlineHours: D.defaults.deadlineHours,
      bktParams: Object.assign({}, D.defaults.bkt),
      schedulerCfg: Object.assign({}, D.defaults.scheduler),
      mastery: {},
      lastSeen: {},
      diagnostic: {},
      history: {},
      reviews: {},
      attempts: [],
      attemptsIndex: {},   // taskId -> attempt 序号，防重复提交刷分
      sessions: [],
      predictions: [],
      completed: [],
      plan: null,
      activeNode: null,
      activeSession: null,
      fitted: null
    };
  }

  function createState() { return defaults(); }

  function save(state, storage, key) {
    try { (storage || global.localStorage).setItem(key || KEY, JSON.stringify(state)); return true; }
    catch (e) { return false; }
  }

  function load(storage, key) {
    try {
      var raw = (storage || global.localStorage).getItem(key || KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (s.version !== 1) return null;
      return Object.assign(defaults(), s);
    } catch (e) { return null; }
  }

  function reset(storage, key) {
    try { (storage || global.localStorage).removeItem(key || KEY); } catch (e) { /* ignore */ }
    return defaults();
  }

  function ensureNode(state, id) {
    if (state.mastery[id] == null) state.mastery[id] = state.bktParams.pInit;
    if (!state.history[id]) state.history[id] = [];
    if (!state.lastSeen[id]) state.lastSeen[id] = Date.now();
    if (!state.reviews[id]) state.reviews[id] = Scheduler.newRecord(id, state.schedulerCfg);
  }

  function decayedMastery(state, now) {
    var out = {};
    D.knowledgePoints.forEach(function (n) {
      var last = state.lastSeen[n.id] || now;
      var days = (now - last) / 86400000;
      out[n.id] = BKT.forget(state.mastery[n.id] == null ? state.bktParams.pInit : state.mastery[n.id], Math.max(0, days), state.bktParams);
    });
    return out;
  }

  function recordObservation(state, id, correct, meta, now) {
    ensureNode(state, id);
    var t = now || Date.now();
    var days = Math.max(0, (t - (state.lastSeen[id] || t)) / 86400000);
    var isDiagnostic = !!(meta && meta.type === 'diagnostic');
    var res = BKT.update(state.mastery[id], correct, state.bktParams, days, { learn: !isDiagnostic });
    state.mastery[id] = res.pL;
    state.lastSeen[id] = t;
    state.predictions.push({ p: res.predicted, y: correct ? 1 : 0, nodeId: id, taskId: (meta && meta.taskId) || null, time: t });
    state.history[id].push({ correct: !!correct, time: t, type: (meta && meta.type) || 'diagnostic', taskId: (meta && meta.taskId) || null });
    return res;
  }

  /** 诊断题提交：一题对应一个知识点，建立初始掌握度 */
  function submitDiagnostic(state, nodeId, choice, now) {
    var node = D.getNode(nodeId);
    if (!node || !node.diagnostic || !node.diagnostic.length) return { ok: false, error: 'no diagnostic question' };
    var q = node.diagnostic[0];
    var correct = Number(choice) === q.answer;
    var res = recordObservation(state, nodeId, correct, { type: 'diagnostic', taskId: q.id }, now);
    state.diagnostic[nodeId] = { choice: Number(choice), correct: correct, time: now || Date.now() };
    state.reviews[nodeId] = Scheduler.review(state.reviews[nodeId] || Scheduler.newRecord(nodeId, state.schedulerCfg), correct, res.pL, now || Date.now(), state.schedulerCfg);
    return { ok: true, correct: correct, explain: q.explain, pL: res.pL };
  }

  function recomputePlan(state, now) {
    var m = decayedMastery(state, now || Date.now());
    state.plan = Planner.planPath({
      nodes: D.knowledgePoints,
      mastery: m,
      deadlineHours: state.deadlineHours,
      threshold: D.defaults.masteryThreshold,
      masteredThreshold: D.defaults.masteredThreshold
    });
    state.plan.generatedAt = now || Date.now();
    return state.plan;
  }

  function startNode(state, id, now) {
    var t = now || Date.now();
    state.activeNode = id;
    state.activeSession = { nodeId: id, start: t, plannedMinutes: D.getNode(id) ? D.getNode(id).minutes : 60 };
    return state.activeSession;
  }

  function endSession(state, now) {
    if (!state.activeSession) return null;
    var s = Object.assign({}, state.activeSession, { end: now || Date.now() });
    state.sessions.push(s);
    state.activeSession = null;
    return s;
  }

  /**
   * 验证任务提交。result: {passed, type, taskId, detail}
   *
   * 防刷分：同一 taskId 只在首次通过时计入掌握度/完成状态；重复提交通过
   * （或以更宽松的判定重交）返回 duplicate=true 且不产生新的 BKT 观测。
   * 首次未通过允许重试——否则学习者无法纠正错误。
   */
  function submitVerification(state, id, result, now) {
    var t = now || Date.now();
    var correct = !!result.passed;
    var taskKey = result.taskId ? (id + '::' + result.taskId) : null;
    if (taskKey && state.attemptsIndex && state.attemptsIndex[taskKey]) {
      return { pL: state.mastery[id], correct: true, duplicate: true,
               planChanged: false, reason: 'task already passed' };
    }
    var res = recordObservation(state, id, correct, { type: result.type || 'verify', taskId: result.taskId }, t);
    state.attempts.push({ nodeId: id, taskId: result.taskId || null, type: result.type || 'verify', passed: correct, time: t, detail: result.detail || null });
    if (correct && taskKey) {
      if (!state.attemptsIndex) state.attemptsIndex = {};
      state.attemptsIndex[taskKey] = state.attempts.length;
    }
    state.reviews[id] = Scheduler.review(state.reviews[id] || Scheduler.newRecord(id, state.schedulerCfg), correct, res.pL, t, state.schedulerCfg);
    if (correct && state.completed.indexOf(id) === -1) state.completed.push(id);
    if (state.activeSession && state.activeSession.nodeId === id) endSession(state, t);
    recomputePlan(state, t);
    return { pL: res.pL, correct: correct, planChanged: true };
  }

  /** 间隔复习提交 */
  function submitReview(state, id, correct, now) {
    var t = now || Date.now();
    var res = recordObservation(state, id, correct, { type: 'review', taskId: null }, t);
    state.reviews[id] = Scheduler.review(state.reviews[id] || Scheduler.newRecord(id, state.schedulerCfg), correct, res.pL, t, state.schedulerCfg);
    recomputePlan(state, t);
    return { pL: res.pL, intervalDays: state.reviews[id].intervalDays, dueAt: state.reviews[id].dueAt };
  }

  /** 用历史观测拟合 BKT 参数，便于对比默认参数 */
  function fitParameters(state) {
    var sequences = D.knowledgePoints.map(function (n) {
      return { observations: (state.history[n.id] || []).map(function (o) { return { correct: o.correct, time: o.time }; }) };
    }).filter(function (s) { return s.observations.length >= 2; });
    if (sequences.length < 2) return null;
    state.fitted = BKT.fit(sequences, state.bktParams);
    return state.fitted;
  }

  function getReport(state, now) {
    return Metrics.evaluate({
      predictions: state.predictions,
      attempts: state.attempts,
      sessions: state.sessions,
      path: (state.plan && state.plan.steps) || [],
      completed: state.completed,
      attempts: state.attempts,
      reviewResults: Object.keys(state.history).reduce(function (a, k) {
        return a.concat(state.history[k].filter(function (h) { return h.type === 'review'; })
          .map(function (h) { return { correct: h.correct }; }));
      }, [])
    });
  }

  function summary(state) {
    var m = decayedMastery(state, Date.now());
    var mastered = D.knowledgePoints.filter(function (n) { return (m[n.id] || 0) >= D.defaults.masteredThreshold; }).length;
    return {
      total: D.knowledgePoints.length,
      mastered: mastered,
      diagnosticDone: Object.keys(state.diagnostic).length,
      attempts: state.attempts.length,
      weak: D.knowledgePoints.filter(function (n) { return (m[n.id] || 0) < D.defaults.masteryThreshold; }).map(function (n) { return n.id; })
    };
  }

  global.SkillPathEngine = {
    KEY: KEY,
    createState: createState,
    save: save,
    load: load,
    reset: reset,
    ensureNode: ensureNode,
    decayedMastery: decayedMastery,
    submitDiagnostic: submitDiagnostic,
    recomputePlan: recomputePlan,
    startNode: startNode,
    endSession: endSession,
    submitVerification: submitVerification,
    submitReview: submitReview,
    fitParameters: fitParameters,
    getReport: getReport,
    summary: summary
  };
})(typeof window !== 'undefined' ? window : globalThis);
