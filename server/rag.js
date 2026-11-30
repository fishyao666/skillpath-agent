/* SkillPath RAG 检索层
 * 纯函数、无网络副作用，可在 Node 下直接 require 自测。
 * 语料来自 src/data.js 中带公开引用的学习材料，使用 BM25 变体检索。
 */
'use strict';

var Data = globalThis.SkillPathData;
if (!Data) {
  require('../src/data.js');
  Data = globalThis.SkillPathData;
}

function normalize(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/* 中英文混合分词：英文/数字按词，中文按单字 + 相邻二元组 */
function tokenize(text) {
  var s = normalize(text).toLowerCase();
  var tokens = [];
  var re = /[a-z0-9]+|[\u4e00-\u9fa5]+/g;
  var m;
  while ((m = re.exec(s)) !== null) {
    var t = m[0];
    if (/^[a-z0-9]+$/.test(t)) { tokens.push(t); continue; }
    for (var i = 0; i < t.length; i++) {
      tokens.push(t.charAt(i));
      if (i + 1 < t.length) tokens.push(t.slice(i, i + 2));
    }
  }
  return tokens;
}

function buildCorpus(data) {
  data = data || Data;
  var chunks = [];
  (data.knowledgePoints || []).forEach(function (node) {
    (node.materials || []).forEach(function (mat, mi) {
      var cites = mat.citations || [];
      chunks.push({
        id: node.id + '-m' + mi,
        nodeId: node.id,
        nodeName: node.name,
        title: mat.title,
        text: mat.content,
        citations: cites.map(function (c, i) {
          return { index: i + 1, label: c.label, url: c.url, note: c.note };
        })
      });
    });
  });
  return chunks;
}

function idfTable(corpus) {
  var df = Object.create(null);
  corpus.forEach(function (c) {
    var seen = Object.create(null);
    tokenize(c.title + ' ' + c.nodeName + ' ' + c.text).forEach(function (t) { seen[t] = 1; });
    Object.keys(seen).forEach(function (t) { df[t] = (df[t] || 0) + 1; });
  });
  var n = corpus.length || 1;
  var table = Object.create(null);
  Object.keys(df).forEach(function (t) {
    table[t] = Math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5));
  });
  return table;
}

function search(corpus, query, topK) {
  topK = topK || 3;
  var idf = idfTable(corpus);
  var qtf = Object.create(null);
  tokenize(query).forEach(function (t) { qtf[t] = (qtf[t] || 0) + 1; });
  var k1 = 1.5, b = 0.75;
  var avgLen = corpus.reduce(function (s, c) {
    return s + tokenize(c.text).length;
  }, 0) / (corpus.length || 1);

  var scored = corpus.map(function (c) {
    var all = tokenize(c.title + ' ' + c.nodeName + ' ' + c.text);
    var tf = Object.create(null);
    all.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
    var score = 0;
    Object.keys(qtf).forEach(function (t) {
      var f = tf[t] || 0;
      if (!f) return;
      var norm = f * (k1 + 1) / (f + k1 * (1 - b + b * all.length / (avgLen || 1)));
      score += (idf[t] || 0) * norm * qtf[t];
    });
    return { chunk: c, score: score };
  });

  scored.sort(function (x, y) { return y.score - x.score; });
  return scored.filter(function (x) { return x.score > 0; }).slice(0, topK).map(function (x, i) {
    return { rank: i + 1, score: x.score, chunk: x.chunk };
  });
}

function buildContext(results, maxChars) {
  maxChars = maxChars || 6000;
  var parts = [], used = 0;
  results.forEach(function (r) {
    var sources = r.chunk.citations.map(function (c) {
      return c.label + ' (' + c.url + ')';
    }).join('; ');
    var piece = '[' + r.rank + '] ' + r.chunk.nodeName + ' · ' + r.chunk.title +
      '\n' + r.chunk.text + '\n来源：' + sources + '\n';
    if (used + piece.length > maxChars) return;
    parts.push(piece);
    used += piece.length;
  });
  return parts.join('\n');
}

function collectSources(results) {
  var out = [], seen = Object.create(null);
  results.forEach(function (r) {
    r.chunk.citations.forEach(function (c) {
      if (seen[c.url]) return;
      seen[c.url] = 1;
      out.push({ label: c.label, url: c.url, note: c.note, nodeId: r.chunk.nodeId });
    });
  });
  return out;
}

module.exports = {
  tokenize: tokenize,
  buildCorpus: buildCorpus,
  search: search,
  buildContext: buildContext,
  collectSources: collectSources
};
