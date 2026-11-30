/* SkillPath - 学习效果评价指标
 * 全局命名空间：window.SkillPathMetrics
 */
(function (global) {
  'use strict';

  function clamp(p) { return Math.max(0, Math.min(1, p)); }
  function mean(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : 0; }

  function logLoss(pairs) {
    if (!pairs.length) return null;
    var eps = 1e-9, loss = 0;
    pairs.forEach(function (x) {
      var p = Math.max(eps, Math.min(1 - eps, x.p));
      loss -= x.y * Math.log(p) + (1 - x.y) * Math.log(1 - p);
    });
    return loss / pairs.length;
  }

  function brierScore(pairs) {
    if (!pairs.length) return null;
    return mean(pairs.map(function (x) { return Math.pow(clamp(x.p) - x.y, 2); }));
  }

  function accuracy(pairs, threshold) {
    if (!pairs.length) return null;
    var t = threshold == null ? 0.5 : threshold;
    return mean(pairs.map(function (x) { return (clamp(x.p) >= t ? 1 : 0) === x.y ? 1 : 0; }));
  }

  /** Mann-Whitney 形式 AUC */
  function auc(pairs) {
    var pos = pairs.filter(function (x) { return x.y === 1; }).map(function (x) { return x.p; });
    var neg = pairs.filter(function (x) { return x.y === 0; }).map(function (x) { return x.p; });
    if (!pos.length || !neg.length) return null;
    var wins = 0, ties = 0;
    pos.forEach(function (a) {
      neg.forEach(function (b) {
        if (a > b) wins++;
        else if (a === b) ties++;
      });
    });
    return (wins + 0.5 * ties) / (pos.length * neg.length);
  }

  function taskPassRate(attempts) {
    if (!attempts || !attempts.length) return null;
    return attempts.filter(function (a) { return a.passed; }).length / attempts.length;
  }

  function learningTime(sessions) {
    var actual = (sessions || []).reduce(function (s, x) {
      return s + (x.end != null && x.start != null ? (x.end - x.start) / 60000 : (x.minutes || 0));
    }, 0);
    var planned = (sessions || []).reduce(function (s, x) { return s + (x.plannedMinutes || 0); }, 0);
    return { actualMinutes: Math.round(actual), plannedMinutes: Math.round(planned),
      deviation: planned ? (actual - planned) / planned : null };
  }

  /** 重复学习比例：重复出现的知识点数 / 总知识点数 */
  function repetitionRatio(path, completed) {
    var ids = (path || []).map(function (x) { return typeof x === 'string' ? x : x.id; });
    var done = (completed || []).map(function (x) { return typeof x === 'string' ? x : x.id; });
    var uniq = {};
    var repeats = 0;
    done.forEach(function (id) { if (uniq[id]) repeats++; else uniq[id] = true; });
    var total = Object.keys(uniq).length;
    return { ratio: total ? repeats / total : 0, repeatedNodes: repeats, uniqueNodes: total };
  }

  function retentionRate(results) {
    if (!results || !results.length) return null;
    return results.filter(function (r) { return r.correct; }).length / results.length;
  }

  /**
   * 汇总评估报告
   * data: {predictions, attempts, sessions, path, completed, reviewResults}
   */
  function evaluate(data) {
    var d = data || {};
    var pairs = d.predictions || [];
    var rep = repetitionRatio(d.path, d.completed);
    var time = learningTime(d.sessions);
    return {
      masteryPrediction: {
        accuracy: accuracy(pairs), logLoss: logLoss(pairs), brierScore: brierScore(pairs), auc: auc(pairs), samples: pairs.length
      },
      taskPassRate: taskPassRate(d.attempts),
      learningTime: time,
      repetition: rep,
      retention: retentionRate(d.reviewResults),
      sampleSize: { attempts: (d.attempts || []).length, reviews: (d.reviewResults || []).length }
    };
  }

  function formatPercent(v) { return v == null ? '—' : (v * 100).toFixed(1) + '%'; }
  function formatNumber(v, digits) { return v == null ? '—' : Number(v).toFixed(digits == null ? 3 : digits); }

  global.SkillPathMetrics = {
    logLoss: logLoss,
    brierScore: brierScore,
    accuracy: accuracy,
    auc: auc,
    taskPassRate: taskPassRate,
    learningTime: learningTime,
    repetitionRatio: repetitionRatio,
    retentionRate: retentionRate,
    evaluate: evaluate,
    formatPercent: formatPercent,
    formatNumber: formatNumber
  };
})(typeof window !== 'undefined' ? window : globalThis);
