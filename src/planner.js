/* SkillPath - 基于知识依赖图谱的动态路径规划
 * 目标：跳过已掌握内容、优先解锁高价值节点、显式暴露知识断层。
 * 全局命名空间：window.SkillPathPlanner
 */
(function (global) {
  'use strict';

  function index(nodes) {
    var m = {};
    nodes.forEach(function (n) { m[n.id] = n; });
    return m;
  }

  /** Kahn 拓扑排序，返回顺序与环检测 */
  function topologicalSort(nodes) {
    var byId = index(nodes);
    var indeg = {}, queue = [], order = [];
    nodes.forEach(function (n) {
      indeg[n.id] = (n.deps || []).filter(function (d) { return byId[d]; }).length;
      if (indeg[n.id] === 0) queue.push(n.id);
    });
    queue.sort(function (a, b) { return (byId[a].difficulty || 3) - (byId[b].difficulty || 3); });
    while (queue.length) {
      var id = queue.shift();
      order.push(id);
      nodes.forEach(function (n) {
        if ((n.deps || []).indexOf(id) !== -1) {
          indeg[n.id]--;
          if (indeg[n.id] === 0) queue.push(n.id);
        }
      });
    }
    return { order: order, hasCycle: order.length !== nodes.length, missing: order.length !== nodes.length };
  }

  /** 每个节点的先决条件是否满足 */
  function computeReadiness(nodes, mastery, threshold) {
    var t = threshold == null ? 0.75 : threshold;
    var byId = index(nodes);
    var result = {};
    nodes.forEach(function (n) {
      var missing = (n.deps || []).filter(function (d) { return byId[d] && (mastery[d] || 0) < t; });
      result[n.id] = { ready: missing.length === 0, missing: missing };
    });
    return result;
  }

  /**
   * 知识断层检测：
   * pseudo-mastery = 节点已判定掌握但前置薄弱（伪掌握，最危险）
   * blocked        = 节点薄弱且前置也薄弱（连锁断层）
   */
  function detectGaps(nodes, mastery, threshold, masteredThreshold) {
    var t = threshold == null ? 0.75 : threshold;
    var mt = masteredThreshold == null ? 0.85 : masteredThreshold;
    var byId = index(nodes);
    var gaps = [];
    nodes.forEach(function (n) {
      var own = mastery[n.id] || 0;
      (n.deps || []).forEach(function (d) {
        if (!byId[d]) return;
        var dep = mastery[d] || 0;
        if (own >= mt && dep < t) {
          gaps.push({ type: 'pseudo-mastery', nodeId: n.id, depId: d, severity: 'high',
            message: '「' + n.name + '」显示已掌握，但前置「' + byId[d].name + '」仍薄弱——可能是猜测通过，建议回验。' });
        } else if (own < t && dep < t) {
          gaps.push({ type: 'blocked', nodeId: n.id, depId: d, severity: 'medium',
            message: '「' + n.name + '」被薄弱前置「' + byId[d].name + '」阻塞，应先补前置。' });
        }
      });
    });
    return gaps;
  }

  /** 从某节点到终止节点的最长依赖链长度（用于关键路径优先级） */
  function criticalLength(id, byId, memo, visiting) {
    if (memo[id] != null) return memo[id];
    if (visiting[id]) return 0;
    visiting[id] = true;
    var children = Object.keys(byId).filter(function (k) { return (byId[k].deps || []).indexOf(id) !== -1; });
    var best = 0;
    children.forEach(function (c) { best = Math.max(best, 1 + criticalLength(c, byId, memo, visiting)); });
    visiting[id] = false;
    memo[id] = best;
    return best;
  }

  /**
   * 动态学习路径规划
   * @param {object} opts {nodes, mastery, deadlineHours, threshold, masteredThreshold}
   */
  function planPath(opts) {
    var nodes = opts.nodes || [];
    var mastery = opts.mastery || {};
    var threshold = opts.threshold == null ? 0.75 : opts.threshold;
    var masteredThreshold = opts.masteredThreshold == null ? 0.85 : opts.masteredThreshold;
    var budgetMinutes = (opts.deadlineHours == null ? 48 : opts.deadlineHours) * 60;
    var byId = index(nodes);
    var projected = {};
    nodes.forEach(function (n) { projected[n.id] = mastery[n.id] || 0; });

    var skipped = nodes.filter(function (n) { return projected[n.id] >= masteredThreshold; })
      .map(function (n) { return { id: n.id, name: n.name, pL: projected[n.id], reason: '已掌握，跳过以避免重复学习' }; });

    var gaps = detectGaps(nodes, mastery, threshold, masteredThreshold);
    var memo = {}, visiting = {};
    var maxCritical = 1;
    nodes.forEach(function (n) { maxCritical = Math.max(maxCritical, criticalLength(n.id, byId, memo, visiting)); });
    var totalDependents = {};
    nodes.forEach(function (n) {
      (n.deps || []).forEach(function (d) { totalDependents[d] = (totalDependents[d] || 0) + 1; });
    });

    var steps = [];
    var remaining = nodes.filter(function (n) { return projected[n.id] < masteredThreshold; });
    var elapsedMinutes = 0;

    while (remaining.length) {
      var readiness = computeReadiness(remaining, projected, threshold);
      var ready = remaining.filter(function (n) { return readiness[n.id].ready; });
      var forced = false;
      if (!ready.length) {
        // 无节点满足前置：选择"缺口最小"的节点强制插入，避免完全停滞，并标注原因
        ready = remaining.slice().sort(function (a, b) {
          return readiness[a.id].missing.length - readiness[b.id].missing.length;
        }).slice(0, 1);
        forced = true;
      }
      var urgentFactor = Math.min(1.5, remaining.reduce(function (s, n) { return s + (n.minutes || 60); }, 0) / Math.max(60, budgetMinutes - elapsedMinutes));
      var scored = ready.map(function (n) {
        var weakness = 1 - projected[n.id];
        var unlock = (totalDependents[n.id] || 0) / Math.max(1, Object.keys(totalDependents).length);
        var critical = criticalLength(n.id, byId, memo, visiting) / maxCritical;
        var diffPenalty = ((n.difficulty || 3) - 3) / 6;
        var score = 3 * weakness + 1.6 * unlock + 1.2 * urgentFactor + 0.8 * critical - 0.4 * diffPenalty;
        return { node: n, score: score, missing: readiness[n.id].missing, forced: forced };
      }).sort(function (a, b) { return b.score - a.score; });

      var pick = scored[0];
      var reason;
      if (pick.forced) {
        reason = '前置条件未满足，但为打破停滞优先处理缺口最少的节点';
      } else if (projected[pick.node.id] < threshold) {
        reason = '掌握度偏低（' + projected[pick.node.id].toFixed(2) + '）且前置已就绪，优先补齐';
      } else {
        reason = '前置就绪，可解锁 ' + (totalDependents[pick.node.id] || 0) + ' 个后续知识点';
      }
      elapsedMinutes += pick.node.minutes || 60;
      steps.push({
        id: pick.node.id,
        name: pick.node.name,
        minutes: pick.node.minutes || 60,
        pL: projected[pick.node.id],
        score: Number(pick.score.toFixed(3)),
        reason: reason,
        overBudget: elapsedMinutes > budgetMinutes,
        cumMinutes: elapsedMinutes
      });
      // 规划时假定学习成功，使后继节点可被解锁；真实掌握度由验证结果更新
      projected[pick.node.id] = Math.max(projected[pick.node.id], threshold + 0.1);
      remaining = remaining.filter(function (n) { return n.id !== pick.node.id; });
    }

    var totalMinutes = steps.reduce(function (s, x) { return s + x.minutes; }, 0);
    return {
      steps: steps,
      skipped: skipped,
      gaps: gaps,
      totalMinutes: totalMinutes,
      budgetMinutes: budgetMinutes,
      feasible: totalMinutes <= budgetMinutes,
      context: {
        deadlineHours: opts.deadlineHours == null ? 48 : opts.deadlineHours,
        threshold: threshold,
        masteredThreshold: masteredThreshold,
        skippedMinutes: skipped.reduce(function (s, x) { var n = byId[x.id]; return s + (n ? n.minutes || 0 : 0); }, 0)
      }
    };
  }

  global.SkillPathPlanner = {
    topologicalSort: topologicalSort,
    computeReadiness: computeReadiness,
    detectGaps: detectGaps,
    criticalLength: criticalLength,
    planPath: planPath
  };
})(typeof window !== 'undefined' ? window : globalThis);
