/* SkillPath - 间隔复习调度（SM-2 变体 + 掌握度调节）
 * 全局命名空间：window.SkillPathScheduler
 */
(function (global) {
  'use strict';

  var DAY = 86400000;

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function newRecord(nodeId, cfg) {
    var c = cfg || {};
    return {
      nodeId: nodeId,
      easeFactor: c.ease || 2.5,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
      correctCount: 0,
      wrongCount: 0,
      lastReviewedAt: null,
      dueAt: Date.now()
    };
  }

  /**
   * 一次复习后的调度更新
   * @returns {object} 新的复习记录（不修改入参）
   */
  function review(record, correct, mastery, now, cfg) {
    var c = cfg || {};
    var base = c.baseIntervalDays || 1;
    var minEase = c.minEase || 1.3;
    var maxInterval = c.maxIntervalDays || 60;
    var r = Object.assign({}, record);
    var t = now || Date.now();
    r.lastReviewedAt = t;
    r.dueAt = t;

    if (correct) {
      var q = mastery >= 0.85 ? 5 : 4;
      r.easeFactor = clamp(r.easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)), minEase, 3.2);
      r.correctCount = (r.correctCount || 0) + 1;
      r.repetitions = (r.repetitions || 0) + 1;
      var next;
      if (r.repetitions <= 1) next = base;
      else if (r.repetitions === 2) next = base * 3;
      else next = (r.intervalDays || base) * r.easeFactor * (0.6 + 0.8 * clamp(mastery, 0, 1));
      r.intervalDays = clamp(Math.round(next), 1, maxInterval);
    } else {
      r.wrongCount = (r.wrongCount || 0) + 1;
      r.lapses = (r.lapses || 0) + 1;
      r.repetitions = 0;
      r.easeFactor = clamp(r.easeFactor - 0.2, minEase, 3.2);
      r.intervalDays = 1;
    }
    r.dueAt = t + r.intervalDays * DAY;
    return r;
  }

  /** 半衰期模型估计当前保持概率 */
  function retentionProbability(record, now) {
    if (!record || !record.lastReviewedAt || !record.intervalDays) return 0;
    var elapsed = Math.max(0, ((now || Date.now()) - record.lastReviewedAt) / DAY);
    var halfLife = Math.max(0.5, record.intervalDays);
    return clamp(Math.pow(0.5, elapsed / halfLife), 0, 1);
  }

  /**
   * 构造复习队列：到期优先，风险 = 遗忘风险 × 掌握薄弱度 × 错题加权
   */
  function buildReviewQueue(records, mastery, now, limit) {
    var t = now || Date.now();
    var items = Object.keys(records).map(function (id) {
      var r = records[id];
      var retention = retentionProbability(r, t);
      var m = mastery[id] || 0;
      var lapseBonus = Math.min(0.25, (r.lapses || 0) * 0.08);
      var overdue = Math.max(0, (t - (r.dueAt || t)) / DAY);
      var risk = clamp((1 - retention) * (1 - m) + lapseBonus + Math.min(0.2, overdue * 0.03), 0, 1);
      return { id: id, record: r, mastery: m, retention: retention, overdueDays: overdue, risk: risk, due: r.dueAt <= t };
    });
    items.sort(function (a, b) {
      if (a.due !== b.due) return a.due ? -1 : 1;
      return b.risk - a.risk;
    });
    return limit ? items.slice(0, limit) : items;
  }

  function wrongBook(records, nodes) {
    var byId = {};
    (nodes || []).forEach(function (n) { byId[n.id] = n; });
    return Object.keys(records)
      .filter(function (id) { return (records[id].lapses || 0) > 0 || (records[id].wrongCount || 0) > 0; })
      .map(function (id) {
        var r = records[id];
        return { id: id, name: byId[id] ? byId[id].name : id, lapses: r.lapses || 0, wrongCount: r.wrongCount || 0, dueAt: r.dueAt };
      })
      .sort(function (a, b) { return b.lapses - a.lapses || b.wrongCount - a.wrongCount; });
  }

  global.SkillPathScheduler = {
    DAY: DAY,
    newRecord: newRecord,
    review: review,
    retentionProbability: retentionProbability,
    buildReviewQueue: buildReviewQueue,
    wrongBook: wrongBook
  };
})(typeof window !== 'undefined' ? window : globalThis);
