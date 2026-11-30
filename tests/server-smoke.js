/* SkillPath AI 代理服务冒烟测试
 * 全部使用 mock provider，不调用真实 API、不产生费用。
 * 运行：node tests/server-smoke.js
 */
'use strict';

var http = require('http');
var Rag = require('../server/rag');
var Provider = require('../server/provider');
var App = require('../server/index');

var pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
function section(name) { console.log('\n[' + name + ']'); }

function start(server) {
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () { resolve(server); });
  });
}
function stop(server) {
  return new Promise(function (resolve) { server.close(resolve); });
}
function request(server, method, urlPath, body) {
  return new Promise(function (resolve, reject) {
    var data = body ? JSON.stringify(body) : null;
    var req = http.request({
      host: '127.0.0.1',
      port: server.address().port,
      path: urlPath,
      method: method,
      headers: data
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
        : {}
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try { json = JSON.parse(text); } catch (e) { /* 非 JSON 响应 */ }
        resolve({ status: res.statusCode, headers: res.headers, json: json, text: text });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async function () {
  section('RAG 检索');
  var corpus = Rag.buildCorpus();
  ok('从领域数据构建 11 个语料片段', corpus.length === 11, String(corpus.length));
  ok('分词含中文二元组', Rag.tokenize('工具调用').indexOf('工具') !== -1);
  var results = Rag.search(corpus, '工具调用与 Function Calling 是什么', 3);
  ok('返回 top3 结果', results.length === 3, String(results.length));
  ok('首位与查询主题相关', /工具调用/.test(results[0].chunk.nodeName), results[0].chunk.nodeName);
  ok('BM25 分数递减', results[0].score >= results[1].score && results[1].score >= results[2].score);
  var context = Rag.buildContext(results);
  ok('上下文带来源编号', /\[1\]/.test(context));
  ok('上下文带公开来源链接', /https?:\/\//.test(context));
  var sources = Rag.collectSources(results);
  var unique = {};
  sources.forEach(function (s) { unique[s.url] = 1; });
  ok('引用来源已去重', sources.length === Object.keys(unique).length);

  section('RAG 可信引用 / 幻觉剔除');
  var grounded = Rag.filterCitations('ReAct 结合推理与行动 [1]。', [1], results);
  ok('有效引用被保留', grounded.grounded === true && grounded.used.length === 1 && grounded.sources.length > 0);
  var hallucinated = Rag.filterCitations('据研究 [1] 与 [9]，另有虚构来源 [2]。', [1, 9], results);
  ok('不存在的来源编号被剔除', hallucinated.dropped.some(function (d) {
    return d.ref === 9 && d.type === 'unknown-source';
  }));
  ok('不存在编号的标注从答案移除', hallucinated.answer.indexOf('[9]') === -1);
  ok('保留真实来源并标记落地', hallucinated.grounded === true && hallucinated.used.indexOf(1) !== -1 &&
     hallucinated.used.indexOf(9) === -1);
  var undeclared = Rag.filterCitations('答案含 [1]。', [], results);
  ok('未声明的标注被剔除且不可信', undeclared.grounded === false && undeclared.answer.indexOf('[1]') === -1);

  section('Provider');
  ok('解析裸 JSON', Provider.extractJson('{"a":1}').a === 1);
  ok('解析 Markdown 代码块 JSON', Provider.extractJson('```json\n{"a":2}\n```').a === 2);
  var noKey = Provider.create({ apiKey: '' });
  var threw = false;
  try { noKey.chat([{ role: 'user', content: 'x' }]); } catch (e) { threw = e.code === 'NO_KEY'; }
  ok('无 Key 时抛出 NO_KEY', threw);

  section('HTTP 端点 · mock provider');
  var fake = {
    hasKey: true,
    model: 'mock-model',
    chatJson: function (messages) {
      var last = messages[messages.length - 1].content;
      if (/通过线/.test(last)) {
        return Promise.resolve({ score: 0.8, passed: true, criteria: [], feedback: '覆盖完整' });
      }
      if (/知识点：/.test(last)) {
        return Promise.resolve({ content: '讲解正文', sources: [{ label: '公开来源' }], note: '说明' });
      }
      // 模拟模型幻觉：标注 [1]（有效）和 [99]（不存在）。
      return Promise.resolve({ answer: '答案 [1]，另有 99 [99]。', used: [1, 99] });
    }
  };
  var server = await start(App.createServer({ provider: fake, envFile: '/nonexistent-env-file' }));

  var health = await request(server, 'GET', '/api/health');
  ok('health 返回 200', health.status === 200);
  ok('health 暴露 configured 状态', health.json.configured === true);
  ok('health 不泄露任何密钥字段', !/api_key|DEEPSEEK_API_KEY|Bearer/i.test(health.text));

  var scored = await request(server, 'POST', '/api/score-explain', {
    prompt: '题', rubric: [{ hint: '点', weight: 1, keyword: '词' }], answer: '答'
  });
  ok('评分端点返回结构化结果', scored.status === 200 && scored.json.source === 'ai' && scored.json.score === 0.8);

  var material = await request(server, 'POST', '/api/generate-material', {
    node: { name: '知识点' }, mastery: 0.3, weakDeps: []
  });
  ok('生成端点返回讲解内容', material.status === 200 && /讲解正文/.test(material.json.content));

  var ragAnswer = await request(server, 'POST', '/api/rag-query', { question: 'ReAct 是什么' });
  ok('RAG 端点返回引用来源', ragAnswer.status === 200 && ragAnswer.json.sources.length > 0);
  ok('RAG 端点剔除幻觉引用 [99]', ragAnswer.json.answer.indexOf('[99]') === -1 &&
     ragAnswer.json.used.indexOf(99) === -1 && ragAnswer.json.grounded === true);
  ok('RAG 端点报告被剔除的引用', Array.isArray(ragAnswer.json.droppedCitations) &&
     ragAnswer.json.droppedCitations.length > 0);

  var preflight = await request(server, 'OPTIONS', '/api/score-explain');
  ok('OPTIONS 预检返回 204', preflight.status === 204);
  ok('响应含 CORS 头', !!preflight.headers['access-control-allow-origin']);

  await stop(server);

  section('无密钥降级');
  var server2 = await start(App.createServer({
    provider: { hasKey: false, model: 'none' }, envFile: '/nonexistent-env-file'
  }));
  var blocked = await request(server2, 'POST', '/api/score-explain', {});
  ok('无 Key 时返回 503', blocked.status === 503);
  ok('错误提示包含环境变量名', /DEEPSEEK_API_KEY/.test(blocked.json.error));
  await stop(server2);

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.error('服务端测试异常：', e);
  process.exit(1);
});
