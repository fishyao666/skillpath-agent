/* 把 SkillPath 打包成可单独发送的 HTML 文件
 * 用法：node tools/build-standalone.js
 * 输出：SkillPath-单文件版.html
 */
'use strict';

var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

var css = fs.readFileSync(path.join(root, 'assets', 'styles.css'), 'utf8');
var bundle = source.replace(
  /<link rel="stylesheet" href="assets\/styles\.css">/,
  '<style>\n/* SkillPath styles · inlined */\n' + css + '\n</style>'
);

var scripts = [
  'src/data.js', 'src/bkt.js', 'src/planner.js', 'src/scheduler.js',
  'src/metrics.js', 'src/auth.js', 'src/engine.js', 'src/ai.js', 'src/app.js'
];

scripts.forEach(function (rel) {
  var tag = '<script src="' + rel + '"></script>';
  if (bundle.indexOf(tag) === -1) throw new Error('未找到脚本标签：' + tag);
  var js = fs.readFileSync(path.join(root, rel), 'utf8');
  // 防止内联 JS 中的字面 </script 提前闭合外层 script 标签
  js = js.replace(/<\/script/gi, '<\\/script');
  bundle = bundle.replace(tag, '<script>\n/* ' + rel + ' · inlined */\n' + js + '\n</script>');
});

if (/<script\s+src=|<link\s+rel="stylesheet"/i.test(bundle)) {
  throw new Error('仍有未内联的外部资源引用');
}

// 部分浏览器在 file:// 下禁用 localStorage，注入内存降级保证双击即可体验
var fallback = '<script>\n' +
  '(function () {\n' +
  '  try { window.localStorage.setItem("__sp_probe", "1"); window.localStorage.removeItem("__sp_probe"); }\n' +
  '  catch (e) {\n' +
  '    var mem = {};\n' +
  '    Object.defineProperty(window, "localStorage", { configurable: true, value: {\n' +
  '      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },\n' +
  '      setItem: function (k, v) { mem[k] = String(v); },\n' +
  '      removeItem: function (k) { delete mem[k]; },\n' +
  '      clear: function () { mem = {}; }\n' +
  '    } });\n' +
  '  }\n' +
  '})();\n' +
  '</script>\n';
bundle = bundle.replace('<body>', '<body>\n' + fallback);

var banner = '<!-- SkillPath 单文件预览版 · 由 tools/build-standalone.js 生成 · ' +
  new Date().toISOString().slice(0, 10) + ' -->\n';
bundle = banner + bundle;

var out = path.join(root, 'SkillPath-单文件版.html');
fs.writeFileSync(out, bundle, 'utf8');
console.log('已生成：' + out);
console.log('大小：' + (Buffer.byteLength(bundle, 'utf8') / 1024).toFixed(1) + ' KB');
