/* SkillPath - 贝叶斯知识追踪（BKT）
 * 标准四参数模型 + 遗忘扩展 + 参数拟合。
 * 全局命名空间：window.SkillPathBKT
 */
(function (global) {
  'use strict';

  var EPS = 1e-9;

  function clamp(p, lo, hi) {
    return Math.max(lo, Math.min(hi, p));
  }

  function safeLog(p) {
    return Math.log(clamp(p, EPS, 1 - EPS));
  }

  /** 单次观测后的掌握后验（不含学习转移） */
  function posterior(pL, correct, params) {
    var slip = params.pSlip;
    var guess = params.pGuess;
    if (correct) {
      var num = pL * (1 - slip);
      var den = num + (1 - pL) * guess;
      return den < EPS ? pL : clamp(num / den, 0, 1);
    }
    var num0 = pL * slip;
    var den0 = num0 + (1 - pL) * (1 - guess);
    return den0 < EPS ? pL : clamp(num0 / den0, 0, 1);
  }

  /** 学习转移：完成一次练习机会后，未掌握者有一定概率转为掌握 */
  function transit(pL, params) {
    return clamp(pL + (1 - pL) * params.pTrans, 0, 1);
  }

  /** 遗忘衰减：距上次练习越久，掌握度向基线回落 */
  function forget(pL, days, params) {
    var rate = params.pForget || 0;
    if (!days || days <= 0 || rate <= 0) return pL;
    var floor = params.pFloor == null ? 0.05 : params.pFloor;
    return clamp(floor + (pL - floor) * Math.exp(-rate * days), 0, 1);
  }

  /**
   * 完整更新：先按时间间隔衰减 → 观测更新 → 学习转移
   * @returns {{pL:number, predicted:number, posterior:number}}
   */
  function update(pL, correct, params, elapsedDays, options) {
    var decayed = forget(pL, elapsedDays || 0, params);
    var predicted = decayed * (1 - params.pSlip) + (1 - decayed) * params.pGuess;
    var post = posterior(decayed, !!correct, params);
    // 诊断只是测量，不产生学习转移；学习/复习才计入 pTrans
    var learn = !options || options.learn !== false;
    return { pL: learn ? transit(post, params) : post, predicted: clamp(predicted, 0, 1), posterior: post };
  }

  /** 将概率映射为掌握等级，供 UI 与路径规划使用 */
  function masteryLabel(pL, threshold) {
    var t = threshold == null ? 0.75 : threshold;
    if (pL >= 0.85) return { key: 'mastered', label: '已掌握', color: 'green' };
    if (pL >= t) return { key: 'likely', label: '基本掌握', color: 'blue' };
    if (pL >= 0.4) return { key: 'partial', label: '部分掌握', color: 'amber' };
    return { key: 'weak', label: '薄弱', color: 'red' };
  }

  /** 一条观测序列的对数损失 */
  function sequenceLogLoss(seq, params) {
    var pL = params.pInit;
    var loss = 0;
    var lastT = seq.startTime || 0;
    for (var i = 0; i < seq.observations.length; i++) {
      var o = seq.observations[i];
      var y = typeof o === 'number' ? o : (o.correct ? 1 : 0);
      var nowT = typeof o === 'number' ? 0 : (o.time || 0);
      // 首个带时间的观测建立基线：此前 lastT 可能是 seq.startTime 或 0，
      // 若不重置为 nowT，days 会错误地用绝对时间戳（巨大值）计算，
      // 或全程为 0，导致拟合完全忽略遗忘间隔。
      if (nowT && !lastT) lastT = nowT;
      var days = nowT && lastT ? (nowT - lastT) / 86400000 : 0;
      if (days > 0) lastT = nowT;
      var decayed = forget(pL, days, params);
      var pred = clamp(decayed * (1 - params.pSlip) + (1 - decayed) * params.pGuess, EPS, 1 - EPS);
      loss -= y * safeLog(pred) + (1 - y) * safeLog(1 - pred);
      pL = transit(posterior(decayed, y === 1, params), params);
    }
    return loss;
  }

  function totalLogLoss(sequences, params) {
    var loss = 0;
    for (var i = 0; i < sequences.length; i++) loss += sequenceLogLoss(sequences[i], params);
    return loss;
  }

  /**
   * 坐标上升拟合 BKT 参数（无需深度学习框架，可在浏览器端运行）。
   * sequences: [{ observations: [0|1 | {correct,time}], startTime? }]
   */
  function fit(sequences, base, options) {
    var opts = options || {};
    var rounds = opts.rounds || 4;
    var grid = opts.grid || {
      pInit: [0.05, 0.15, 0.3, 0.5],
      pTrans: [0.05, 0.15, 0.3, 0.5],
      pSlip: [0.02, 0.08, 0.15, 0.25],
      pGuess: [0.05, 0.15, 0.25, 0.4],
      pForget: [0, 0.02, 0.06, 0.12]
    };
    var params = Object.assign({}, base, { pFloor: base.pFloor == null ? 0.05 : base.pFloor });
    var best = totalLogLoss(sequences, params);
    var keys = ['pInit', 'pTrans', 'pSlip', 'pGuess', 'pForget'];
    for (var r = 0; r < rounds; r++) {
      var improved = false;
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        var current = params[key];
        for (var g = 0; g < grid[key].length; g++) {
          var cand = grid[key][g];
          if (cand === current) continue;
          params[key] = cand;
          var loss = totalLogLoss(sequences, params);
          if (loss < best - 1e-9) { best = loss; current = cand; improved = true; }
          else params[key] = current;
        }
      }
      if (!improved) break;
    }
    return { params: params, logLoss: best, observations: sequences.reduce(function (a, s) { return a + s.observations.length; }, 0) };
  }

  global.SkillPathBKT = {
    clamp: clamp,
    posterior: posterior,
    transit: transit,
    forget: forget,
    update: update,
    masteryLabel: masteryLabel,
    sequenceLogLoss: sequenceLogLoss,
    totalLogLoss: totalLogLoss,
    fit: fit
  };
})(typeof window !== 'undefined' ? window : globalThis);
