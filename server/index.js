/* SkillPath 本地 AI 代理服务
 * 用法：DEEPSEEK_API_KEY=xxx node server/index.js
 * 密钥只从环境变量或本地 .env.local 读取，绝不返回给前端。
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var Rag = require('./rag');
var Provider = require('./provider');

function loadEnvFile(file) {
  var out = {};
  try {
    var text = fs.readFileSync(file, 'utf8');
    text.split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (!m) return;
      var v = m[2].trim();
      if ((v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') ||
          (v.charAt(0) === "'" && v.charAt(v.length - 1) === "'")) {
        v = v.slice(1, -1);
      }
      out[m[1]] = v;
    });
  } catch (e) { /* 文件不存在时忽略 */ }
  return out;
}

function clamp01(v) {
  v = Number(v);
  if (!isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function sendJson(res, code, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    var chunks = [], size = 0;
    req.on('data', function (c) {
      size += c.length;
      if (size > (limit || 1024 * 1024)) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function scorePrompt(body) {
  var rubric = Array.isArray(body.rubric) ? body.rubric : [];
  var lines = rubric.map(function (r, i) {
    return (i + 1) + '. ' + r.hint + '（权重 ' + r.weight + '；参考关键词「' + r.keyword + '」）';
  }).join('\n');
  return [
    { role: 'system', content: '你是 SkillPath 的解释题评分助手。按量规评估语义正确性，允许不同措辞表达同一含义，不因未出现参考关键词就否定正确表述。只输出 JSON，不要 Markdown 代码块。' },
    { role: 'user', content:
      '题目：' + String(body.prompt || '') + '\n\n' +
      '评分量规：\n' + (lines || '（无量规，按题目整体正确性评分）') + '\n\n' +
      '学生回答：\n"""\n' + String(body.answer || '') + '\n"""\n\n' +
      '通过线为 score >= 0.6。\n' +
      '输出 JSON：{"score": 0到1的数字, "passed": true或false, "criteria": [{"hint": "量规项", "hit": true或false, "reason": "简短理由"}], "feedback": "2到3句中文反馈，指出缺失点与改进建议"}'
    }
  ];
}

function materialPrompt(body) {
  var node = body.node || {};
  var mastery = clamp01(body.mastery);
  var weakDeps = Array.isArray(body.weakDeps) ? body.weakDeps : [];
  var focus = String(body.focus || '');
  return [
    { role: 'system', content: '你是 SkillPath 的个性化学习材料生成器。只输出 JSON，不要 Markdown 代码块。不要编造文献标题或网址。' },
    { role: 'user', content:
      '知识点：' + String(node.name || '') + '\n' +
      '说明：' + String(node.desc || '') + '\n' +
      '学习目标：' + (node.objectives || []).join('；') + '\n' +
      '当前掌握度：' + mastery.toFixed(2) + '\n' +
      '薄弱前置：' + (weakDeps.length ? weakDeps.join('、') : '无') + '\n' +
      '学习者关注点：' + (focus || '未指定') + '\n\n' +
      '要求：写 300 到 500 字中文讲解，针对上述薄弱点而不是泛泛介绍；包含 1 到 2 个具体例子；' +
      '提到可靠公开资料时写出来源名称，不确定来源就不要写。\n' +
      '输出 JSON：{"content": "讲解正文", "sources": [{"label": "来源名称", "note": "对应哪个论点"}], "note": "一句话说明本节为何这样写"}'
    }
  ];
}

function ragPrompt(question, context) {
  return [
    { role: 'system', content: '你是 SkillPath 的学习助手。仅依据给定资料片段回答问题，不得编造资料中没有的事实。每个关键论断用 [n] 标注来源编号；资料不足时明确说明。只输出 JSON，不要 Markdown 代码块。' },
    { role: 'user', content:
      '问题：' + question + '\n\n' +
      '资料片段：\n' + context + '\n\n' +
      '输出 JSON：{"answer": "带 [n] 标注的中文回答", "used": [使用的来源编号数组]}'
    }
  ];
}

function createServer(options) {
  options = options || {};
  var envFile = loadEnvFile(options.envFile || path.join(__dirname, '..', '.env.local'));
  var apiKey = options.apiKey || process.env.DEEPSEEK_API_KEY || envFile.DEEPSEEK_API_KEY || '';
  var provider = options.provider || Provider.create({
    apiKey: apiKey,
    baseUrl: process.env.DEEPSEEK_BASE_URL || envFile.DEEPSEEK_BASE_URL,
    model: process.env.DEEPSEEK_MODEL || envFile.DEEPSEEK_MODEL,
    timeoutMs: Number(process.env.AI_TIMEOUT_MS || envFile.AI_TIMEOUT_MS || 30000)
  });
  var corpus = Rag.buildCorpus();

  function handleScore(body) {
    return provider.chatJson(scorePrompt(body), { temperature: 0.2 }).then(function (r) {
      var score = clamp01(r.score);
      return {
        source: 'ai',
        score: score,
        passed: typeof r.passed === 'boolean' ? r.passed : score >= 0.6,
        criteria: Array.isArray(r.criteria) ? r.criteria : [],
        feedback: String(r.feedback || '')
      };
    });
  }

  function handleMaterial(body) {
    return provider.chatJson(materialPrompt(body), { temperature: 0.5 }).then(function (r) {
      return {
        source: 'ai',
        content: String(r.content || ''),
        sources: Array.isArray(r.sources) ? r.sources : [],
        note: String(r.note || '')
      };
    });
  }

  function handleRag(body) {
    var question = String(body.question || '').trim();
    if (!question) return Promise.reject(new Error('问题不能为空'));
    var topK = Math.max(1, Math.min(6, Number(body.topK) || 3));
    var results = Rag.search(corpus, question, topK);
    if (!results.length) {
      return Promise.resolve({ source: 'rag', answer: '本地语料库中没有与该问题相关的内容。', used: [], sources: [] });
    }
    return provider.chatJson(ragPrompt(question, Rag.buildContext(results)), { temperature: 0.3 })
      .then(function (r) {
        // 可信引用：剔除模型编造的 [n] / used 编号，只返回真实检索到的来源。
        var verified = Rag.filterCitations(r.answer, r.used, results);
        return {
          source: 'rag',
          answer: verified.answer,
          used: verified.used,
          sources: verified.sources,
          grounded: verified.grounded,
          droppedCitations: verified.dropped
        };
      });
  }

  function handler(req, res) {
    var origin = req.headers.origin || '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    var url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch (e) { return sendJson(res, 400, { error: '请求路径无效' }); }

    /* 健康检查故意不要求密钥，前端靠它决定降级 */
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'skillpath-ai',
        version: 1,
        provider: 'deepseek',
        model: provider.model,
        configured: !!provider.hasKey,
        ragChunks: corpus.length
      });
    }

    if (req.method !== 'POST') return sendJson(res, 404, { error: '未找到端点' });
    if (!provider.hasKey) {
      return sendJson(res, 503, { error: '服务端未配置 DEEPSEEK_API_KEY', hint: '请在 server/.env.local 或环境变量中设置' });
    }

    readBody(req).then(function (body) {
      var task;
      if (url.pathname === '/api/score-explain') task = handleScore(body);
      else if (url.pathname === '/api/generate-material') task = handleMaterial(body);
      else if (url.pathname === '/api/rag-query') task = handleRag(body);
      else return sendJson(res, 404, { error: '未找到端点' });
      return task.then(function (result) { sendJson(res, 200, result); });
    }).catch(function (e) {
      sendJson(res, 500, { error: e && e.message ? e.message : String(e) });
    });
  }

  return http.createServer(handler);
}

if (require.main === module) {
  var port = Number(process.env.PORT || 8787);
  var server = createServer();
  server.listen(port, '127.0.0.1', function () {
    var keyConfigured = !!loadEnvFile(path.join(__dirname, '..', '.env.local')).DEEPSEEK_API_KEY ||
      !!process.env.DEEPSEEK_API_KEY;
    console.log('SkillPath AI 代理已启动：http://127.0.0.1:' + port);
    console.log('DeepSeek Key：' + (keyConfigured ? '已配置' : '未配置（前端会自动降级）'));
    console.log('健康检查：http://127.0.0.1:' + port + '/api/health');
  });
}

module.exports = {
  createServer: createServer,
  loadEnvFile: loadEnvFile,
  scorePrompt: scorePrompt,
  materialPrompt: materialPrompt,
  ragPrompt: ragPrompt
};
