/* SkillPath AI 客户端
 * 只与本机代理服务通信，不接触、不保存任何 API 密钥。
 * 代理不可用或调用失败时，所有方法返回 null，由调用方走本地降级。
 */
(function (global) {
  'use strict';

  var DEFAULT_ENDPOINT = 'http://127.0.0.1:8787';
  var ready = false;
  var lastCheck = 0;
  var checking = null;
  var endpointOverride = null;

  function endpoint() {
    if (endpointOverride) return endpointOverride.replace(/\/$/, '');
    try {
      var saved = global.localStorage && global.localStorage.getItem('skillpath.ai.endpoint');
      if (saved) return String(saved).replace(/\/$/, '');
    } catch (e) { /* 存储不可用时用默认值 */ }
    return DEFAULT_ENDPOINT;
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error('AI 请求超时')); }
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (done) return; done = true; clearTimeout(timer); resolve(v);
      }, function (e) {
        if (done) return; done = true; clearTimeout(timer); reject(e);
      });
    });
  }

  function check(force) {
    if (checking) return checking;
    if (!force && Date.now() - lastCheck < 30000) return Promise.resolve(ready);
    if (typeof global.fetch !== 'function') {
      ready = false; lastCheck = Date.now();
      return Promise.resolve(false);
    }
    checking = withTimeout(
      global.fetch(endpoint() + '/api/health', { method: 'GET' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return !!(j && j.ok && j.configured); })
        .catch(function () { return false; }), 2500
    ).then(function (v) {
      ready = v; lastCheck = Date.now(); checking = null; return v;
    }, function () {
      ready = false; lastCheck = Date.now(); checking = null; return false;
    });
    return checking;
  }

  function post(api, body, timeoutMs) {
    if (typeof global.fetch !== 'function') return Promise.resolve(null);
    return withTimeout(
      global.fetch(endpoint() + api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return j && !j.error ? j : null; })
        .catch(function () { return null; }), timeoutMs || 30000
    ).catch(function () { return null; });
  }

  function setEndpoint(url) {
    endpointOverride = url ? String(url).replace(/\/$/, '') : null;
    try {
      if (endpointOverride) global.localStorage.setItem('skillpath.ai.endpoint', endpointOverride);
      else global.localStorage.removeItem('skillpath.ai.endpoint');
    } catch (e) { /* 忽略 */ }
    ready = false; lastCheck = 0;
    return endpointOverride;
  }

  global.SkillPathAI = {
    check: check,
    isReady: function () { return ready; },
    endpoint: endpoint,
    setEndpoint: setEndpoint,
    scoreExplain: function (payload) { return post('/api/score-explain', payload, 30000); },
    generateMaterial: function (payload) { return post('/api/generate-material', payload, 60000); },
    ragQuery: function (payload) { return post('/api/rag-query', payload, 30000); }
  };
})(window);
