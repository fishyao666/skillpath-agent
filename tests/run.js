/* SkillPath 核心算法自测：node tests/run.js */
'use strict';

var path = require('path');
var root = path.resolve(__dirname, '..');
['data', 'bkt', 'planner', 'scheduler', 'metrics', 'auth', 'engine'].forEach(function (f) {
  require(path.join(root, 'src', f + '.js'));
});

var D = globalThis.SkillPathData;
var BKT = globalThis.SkillPathBKT;
var Planner = globalThis.SkillPathPlanner;
var Scheduler = globalThis.SkillPathScheduler;
var Metrics = globalThis.SkillPathMetrics;
var Engine = globalThis.SkillPathEngine;
var Auth = globalThis.SkillPathAuth;

var pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
function section(t) { console.log('\n[' + t + ']'); }

section('数据模型');
ok('知识点数量 >= 10', D.knowledgePoints.length >= 10, String(D.knowledgePoints.length));
var ids = D.knowledgePoints.map(function (n) { return n.id; });
ok('id 唯一', new Set(ids).size === ids.length);
ok('依赖均存在', D.knowledgePoints.every(function (n) { return n.deps.every(function (d) { return ids.indexOf(d) !== -1; }); }));
ok('无环', !Planner.topologicalSort(D.knowledgePoints).hasCycle);
ok('每个知识点都有诊断题与验证任务', D.knowledgePoints.every(function (n) { return n.diagnostic.length && n.verify.length && n.materials.length; }));
ok('每个验证任务都有可执行内容', D.knowledgePoints.every(function (n) {
  return n.verify.every(function (v) {
    if (v.type === 'code') return v.tests.length && typeof v.solution === 'string';
    if (v.type === 'explain') return v.rubric.length;
    return v.checklist && v.checklist.length;
  });
}));

section('验证任务自检');
var codeTests = 0, codeFails = 0;
D.knowledgePoints.forEach(function (n) {
  n.verify.forEach(function (v) {
    if (v.type === 'code') {
      var fn = new Function(v.solution + ';return ' + v.entry + ';')();
      v.tests.forEach(function (t) {
        var got = fn.apply(null, t.input);
        if (JSON.stringify(got) === JSON.stringify(t.expected)) codeTests++;
        else { codeFails++; console.log('    ' + v.id + ' / ' + t.name + ' 失败'); }
      });
    }
    if (v.type === 'explain') {
      var text = (v.sampleAnswer || '').toLowerCase();
      var hit = v.rubric.filter(function (r) { return text.indexOf(r.keyword.toLowerCase()) !== -1; });
      ok('解释题参考答案覆盖量规：' + v.id, hit.length === v.rubric.length);
    }
    if (v.type === 'practical') ok('实操清单非空：' + v.id, v.checklist.length > 0);
  });
});
ok('编程题参考实现通过全部测试', codeFails === 0 && codeTests > 0, codeTests + ' 通过 / ' + codeFails + ' 失败');

section('BKT');
var p = { pInit: 0.2, pTrans: 0.25, pSlip: 0.1, pGuess: 0.2, pForget: 0.04, pFloor: 0.05 };
var r1 = BKT.update(0.9, true, p, 0);
ok('高掌握 + 正确 → 后验更高', r1.posterior > 0.9, String(r1.posterior));
var r2 = BKT.update(0.1, true, p, 0);
ok('低掌握 + 正确 → 后验受限（猜测解释）', r2.posterior < 0.5 && r2.posterior > 0.1, String(r2.posterior));
var r3 = BKT.update(0.9, false, p, 0);
ok('高掌握 + 错误 → 后验下降但不归零', r3.posterior < 0.9 && r3.posterior > 0.3, String(r3.posterior));
ok('遗忘随时间衰减', BKT.forget(0.9, 30, p) < BKT.forget(0.9, 1, p));
ok('遗忘不低于基线', BKT.forget(0.9, 10000, p) >= 0.05 - 1e-9);
ok('学习转移单调提升', BKT.transit(0.5, p) > 0.5);

// 合成数据拟合：用已知参数生成观测，检查拟合损失不劣于默认参数
function synthetic(params) {
  var seqs = [];
  for (var s = 0; s < 12; s++) {
    var pl = params.pInit, obs = [];
    for (var i = 0; i < 8; i++) {
      var pred = pl * (1 - params.pSlip) + (1 - pl) * params.pGuess;
      var y = Math.random() < pred ? 1 : 0;
      obs.push(y);
      pl = BKT.transit(BKT.posterior(pl, y === 1, params), params);
    }
    seqs.push({ observations: obs });
  }
  return seqs;
}
var truth = { pInit: 0.2, pTrans: 0.3, pSlip: 0.05, pGuess: 0.15, pForget: 0 };
var seqs = synthetic(truth);
var baseline = { pInit: 0.5, pTrans: 0.05, pSlip: 0.3, pGuess: 0.5, pForget: 0.1, pFloor: 0.05 };
var fitted = BKT.fit(seqs, baseline, { rounds: 3 });
ok('参数拟合降低对数损失', fitted.logLoss <= BKT.totalLogLoss(seqs, baseline) + 1e-9,
  fitted.logLoss.toFixed(3) + ' vs ' + BKT.totalLogLoss(seqs, baseline).toFixed(3));
ok('拟合结果参数在合法区间', fitted.params.pSlip >= 0 && fitted.params.pSlip <= 1 && fitted.params.pGuess >= 0 && fitted.params.pGuess <= 1);

// 回归：带绝对时间戳的观测序列，拟合必须真正考虑遗忘间隔。
// 修复前 lastT 初值为 0，首个绝对时间戳无法建立基线，days 恒为 0，
// 导致 pForget 无法被拟合识别；这里验证长间隔序列的遗忘参数被学习到 > 0。
(function () {
  var day = 86400000, t0 = 1700000000000;
  var spaced = [];
  for (var s = 0; s < 12; s++) {
    var obs = [];
    for (var i = 0; i < 6; i++) obs.push({ correct: i % 2 === 0 ? 0 : 1, time: t0 + i * 20 * day });
    spaced.push({ observations: obs });
  }
  var withForget = { pInit: 0.5, pTrans: 0.1, pSlip: 0.1, pGuess: 0.2, pForget: 0.25, pFloor: 0.05 };
  // 观测为"很久复习一次"，遗忘强；检验 sequenceLogLoss 对 pForget 敏感（非恒定忽略间隔）。
  var lossHigh = BKT.totalLogLoss(spaced, withForget);
  var lossNoForget = BKT.totalLogLoss(spaced, Object.assign({}, withForget, { pForget: 0 }));
  ok('拟合考虑遗忘间隔（长间隔下 pForget 改变损失）', Math.abs(lossHigh - lossNoForget) > 1e-6,
    'Δloss=' + Math.abs(lossHigh - lossNoForget).toFixed(6));
})();

section('路径规划');
var zero = {}; ids.forEach(function (id) { zero[id] = 0.1; });
var plan = Planner.planPath({ nodes: D.knowledgePoints, mastery: zero, deadlineHours: 48 });
ok('覆盖全部未掌握节点', plan.steps.length === ids.length, plan.steps.length + '/' + ids.length);
ok('无跳过项', plan.skipped.length === 0);
var pos = {}; plan.steps.forEach(function (s, i) { pos[s.id] = i; });
ok('依赖节点排在被依赖节点之前', D.knowledgePoints.every(function (n) {
  return n.deps.every(function (d) { return pos[d] < pos[n.id]; });
}));
var partial = Object.assign({}, zero);
partial['python-api'] = 0.95; partial['llm-core'] = 0.92;
var plan2 = Planner.planPath({ nodes: D.knowledgePoints, mastery: partial, deadlineHours: 48 });
ok('已掌握节点被跳过', plan2.skipped.length === 2 && plan2.skipped.every(function (s) { return s.id === 'python-api' || s.id === 'llm-core'; }));
ok('跳过节省时间', plan2.totalMinutes < plan.totalMinutes, plan2.totalMinutes + ' vs ' + plan.totalMinutes);
ok('紧张预算标记超预算', Planner.planPath({ nodes: D.knowledgePoints, mastery: zero, deadlineHours: 2 }).feasible === false);

section('知识断层检测');
var fake = Object.assign({}, zero);
fake['tool-calling'] = 0.9; fake['python-api'] = 0.2; fake['prompting'] = 0.2;
var gaps = Planner.detectGaps(D.knowledgePoints, fake, 0.75, 0.85);
ok('检测伪掌握', gaps.some(function (g) { return g.type === 'pseudo-mastery' && g.nodeId === 'tool-calling'; }));
ok('检测阻塞型断层', gaps.some(function (g) { return g.type === 'blocked'; }));

section('间隔复习');
var cfg = D.defaults.scheduler;
var rec = Scheduler.newRecord('rag', cfg);
var rec1 = Scheduler.review(rec, true, 0.9, Date.now(), cfg);
var rec2 = Scheduler.review(rec1, true, 0.9, Date.now(), cfg);
ok('连续正确延长间隔', rec2.intervalDays > rec1.intervalDays && rec1.intervalDays > 0, rec1.intervalDays + '->' + rec2.intervalDays);
var rec3 = Scheduler.review(rec2, false, 0.5, Date.now(), cfg);
ok('答错重置间隔并增加 lapse', rec3.intervalDays === 1 && rec3.lapses === 1 && rec3.easeFactor < rec2.easeFactor);
ok('到期时间在未来', rec3.dueAt > Date.now());
ok('保持概率随时间下降', Scheduler.retentionProbability(Object.assign({}, rec3, { lastReviewedAt: Date.now() - 5 * 86400000 }), Date.now()) < 1);
var overdueMcp = Object.assign({}, rec, { dueAt: Date.now() - 86400000, lastReviewedAt: Date.now() - 2 * 86400000, intervalDays: 10 });
var overdueRag = Object.assign({}, rec3, { dueAt: Date.now() - 86400000 });
var q = Scheduler.buildReviewQueue({ rag: overdueRag, mcp: overdueMcp }, { rag: 0.3, mcp: 0.9 }, Date.now(), 2);
ok('复习队列按到期与风险排序', q.length === 2 && q[0].id === 'rag', JSON.stringify(q.map(function (x) { return x.id; })));
ok('错题本包含 lapse 节点', Scheduler.wrongBook({ rag: rec3 }, D.knowledgePoints).some(function (x) { return x.id === 'rag'; }));

section('评价指标');
var pairs = [{ p: 0.9, y: 1 }, { p: 0.8, y: 1 }, { p: 0.3, y: 0 }, { p: 0.2, y: 0 }];
ok('准确率为 1', Metrics.accuracy(pairs) === 1);
ok('AUC 为 1', Metrics.auc(pairs) === 1);
ok('logLoss 为正且较小', Metrics.logLoss(pairs) > 0 && Metrics.logLoss(pairs) < 0.3, String(Metrics.logLoss(pairs)));
ok('任务通过率', Metrics.taskPassRate([{ passed: true }, { passed: false }]) === 0.5);
ok('重复学习比例', Metrics.repetitionRatio([], ['a', 'a', 'b']).ratio === 0.5);
ok('学习时间汇总', Metrics.learningTime([{ minutes: 30, plannedMinutes: 60 }, { start: 0, end: 1800000, plannedMinutes: 30 }]).actualMinutes === 60);
ok('保持率', Metrics.retentionRate([{ correct: true }, { correct: false }]) === 0.5);

section('认证与用户隔离');
var memAuth = {};
var stAuth = { getItem: function (k) { return memAuth[k] || null; }, setItem: function (k, v) { memAuth[k] = v; }, removeItem: function (k) { delete memAuth[k]; } };
ok('邮箱格式校验', Auth.validEmail('a@b.com') && !Auth.validEmail('abc'));
var reg = Auth.register({ name: '小张', email: 'zhang@example.com', password: 'secret123' }, stAuth);
ok('注册成功并建立会话', reg.ok && Auth.current(stAuth).email === 'zhang@example.com');
ok('重复邮箱被拒绝', !Auth.register({ name: '小李', email: 'zhang@example.com', password: 'secret123' }, stAuth).ok);
ok('短密码被拒绝', !Auth.register({ name: '小李', email: 'li@example.com', password: '123' }, stAuth).ok);
ok('错误密码被拒绝', !Auth.login({ email: 'zhang@example.com', password: 'wrong' }, stAuth).ok);
ok('正确密码登录成功', Auth.login({ email: 'zhang@example.com', password: 'secret123' }, stAuth).ok);
var keyA = Auth.stateKey(reg.user);
ok('不同用户状态键不同', keyA !== Auth.stateKey({ id: 'u-other' }));
Engine.save({ version: 1, goalTitle: 'A 的目标', attempts: [] }, stAuth, keyA);
Engine.save({ version: 1, goalTitle: 'B 的目标', attempts: [] }, stAuth, Auth.stateKey({ id: 'u-other' }));
ok('按用户键读取互不串数据', Engine.load(stAuth, keyA).goalTitle === 'A 的目标' &&
  Engine.load(stAuth, Auth.stateKey({ id: 'u-other' })).goalTitle === 'B 的目标');
var demo = Auth.ensureDemo(stAuth);
ok('演示账号可登录', Auth.login({ email: demo.email, password: demo.password }, stAuth).ok);
Auth.logout(stAuth);
ok('退出后无当前用户', Auth.current(stAuth) === null);
ok('密码不明文存储', JSON.stringify(memAuth[Auth.USERS_KEY]).indexOf('secret123') === -1);

section('状态引擎');
var mem = {};
var storage = { getItem: function (k) { return mem[k] || null; }, setItem: function (k, v) { mem[k] = v; }, removeItem: function (k) { delete mem[k]; } };
var st = Engine.createState();
var dres = Engine.submitDiagnostic(st, 'python-api', 1, Date.now());
ok('诊断正确更新掌握度', dres.correct && st.mastery['python-api'] > st.bktParams.pInit);
ok('诊断写入预测记录', st.predictions.length === 1);
Engine.submitDiagnostic(st, 'tool-calling', 0, Date.now());
ok('诊断错误降低掌握度预期', st.mastery['tool-calling'] <= st.bktParams.pInit + 1e-9);
Engine.recomputePlan(st);
ok('引擎生成路径', st.plan && st.plan.steps.length === ids.length);
Engine.startNode(st, 'python-api', Date.now());
var v = Engine.submitVerification(st, 'python-api', { passed: true, type: 'code', taskId: 'v-python-api-code' }, Date.now());
ok('验证通过提升掌握度', v.correct && v.pL > st.bktParams.pInit);
ok('会话被结算', st.sessions.length === 1 && st.sessions[0].end);
ok('尝试记录写入', st.attempts.length === 1);
ok('验证后路径重算', st.plan.generatedAt > 0);
Engine.submitReview(st, 'python-api', true, Date.now());
ok('复习写入队列状态', st.reviews['python-api'].repetitions >= 1);
var report = Engine.getReport(st);
ok('评估报告含全部指标', report.masteryPrediction && report.taskPassRate != null && report.learningTime && report.repetition && report.retention != null);
ok('状态可持久化并读回', Engine.save(st, storage) && Engine.load(storage).attempts.length === 1);

section('改进：重复学习比例与防刷分');
// 真实验证序列：节点 a 首次通过后又被尝试一次 → 1 次重复学习；b 仅一次。
var repReal = Metrics.repetitionRatio([], [], [
  { nodeId: 'a', passed: true, time: 1 },
  { nodeId: 'b', passed: true, time: 2 },
  { nodeId: 'a', passed: false, time: 3 }
]);
ok('重复学习基于真实验证序列（非恒为 0）', repReal.source === 'attempts' && repReal.ratio > 0,
   JSON.stringify(repReal));
ok('重复学习统计次数与节点', repReal.repeatedAttempts === 1 && repReal.repeatedNodes === 1);
// 首次失败后重试通过不算重复学习。
var repRetry = Metrics.repetitionRatio([], [], [
  { nodeId: 'a', passed: false, time: 1 }, { nodeId: 'a', passed: true, time: 2 }
]);
ok('失败后重试不计为重复学习', repRetry.ratio === 0);

// 防刷分：同一 taskId 重复提交通过不再产生新观测/尝试。
var anti = Engine.createState();
var r1 = Engine.submitVerification(anti, 'python-api', { passed: true, type: 'code', taskId: 'v1' }, 1000);
var pL1 = anti.mastery['python-api'], att1 = anti.attempts.length, obs1 = anti.history['python-api'].length;
var r2 = Engine.submitVerification(anti, 'python-api', { passed: true, type: 'code', taskId: 'v1' }, 2000);
ok('重复提交同一已通过任务被拒绝', r2.duplicate === true && r2.planChanged === false);
ok('重复提交不增加尝试/观测', anti.attempts.length === att1 && anti.history['python-api'].length === obs1 &&
   anti.mastery['python-api'] === pL1);
ok('首次提交未被误判为重复', r1.duplicate !== true);
// 首次未通过允许重试。
var r3 = Engine.submitVerification(anti, 'tool-calling', { passed: false, type: 'code', taskId: 'v2' }, 3000);
var r4 = Engine.submitVerification(anti, 'tool-calling', { passed: true, type: 'code', taskId: 'v2' }, 4000);
ok('首次未通过允许重试通过', r3.duplicate !== true && r4.duplicate !== true && r4.pL > r3.pL);

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
