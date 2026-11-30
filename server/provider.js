/* DeepSeek API 调用封装
 * 只存在于服务端；fetch 实现可注入，便于离线自测。
 */
'use strict';

var DEFAULT_BASE = 'https://api.deepseek.com/v1';
var DEFAULT_MODEL = 'deepseek-chat';

function extractJson(text) {
  var s = String(text == null ? '' : text).trim();
  var fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  var start = s.indexOf('{');
  var end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('模型未返回可解析的 JSON');
  return JSON.parse(s.slice(start, end + 1));
}

function create(options) {
  options = options || {};
  var apiKey = options.apiKey || '';
  var baseUrl = (options.baseUrl || DEFAULT_BASE).replace(/\/$/, '');
  var model = options.model || DEFAULT_MODEL;
  var fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  var timeoutMs = Number(options.timeoutMs) || 30000;

  function chat(messages, opts) {
    if (!apiKey) {
      var e = new Error('服务端未配置 DEEPSEEK_API_KEY');
      e.code = 'NO_KEY';
      throw e;
    }
    if (!fetchImpl) {
      var e2 = new Error('需要 Node 18+ 的原生 fetch');
      e2.code = 'NO_FETCH';
      throw e2;
    }
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, (opts && opts.timeoutMs) || timeoutMs) : null;
    var payload = {
      model: model,
      messages: messages,
      temperature: opts && typeof opts.temperature === 'number' ? opts.temperature : 0.3,
      stream: false
    };
    return fetchImpl(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.text().then(function (t) {
          throw new Error('DeepSeek HTTP ' + resp.status + ': ' + String(t).slice(0, 300));
        });
      }
      return resp.json();
    }).then(function (json) {
      var content = json && json.choices && json.choices[0] &&
        json.choices[0].message && json.choices[0].message.content;
      if (!content) throw new Error('模型返回内容为空');
      return content;
    }).then(function (content) {
      if (timer) clearTimeout(timer);
      return content;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function chatJson(messages, opts) {
    return chat(messages, opts).then(function (content) { return extractJson(content); });
  }

  return {
    chat: chat,
    chatJson: chatJson,
    hasKey: !!apiKey,
    model: model,
    baseUrl: baseUrl
  };
}

module.exports = {
  create: create,
  extractJson: extractJson,
  DEFAULT_BASE: DEFAULT_BASE,
  DEFAULT_MODEL: DEFAULT_MODEL
};
