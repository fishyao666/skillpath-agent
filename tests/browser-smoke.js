/* SkillPath 页面渲染冒烟测试
 * 依赖：npm install --no-save --prefix /tmp/skillpath-jsdom jsdom
 * 运行：node tests/browser-smoke.js
 */
'use strict';
var path = require('path');
var JSDOM = require('C:/Users/yolanda/AppData/Local/Temp/skillpath-jsdom/node_modules/jsdom').JSDOM;
var VirtualConsole = require('C:/Users/yolanda/AppData/Local/Temp/skillpath-jsdom/node_modules/jsdom').VirtualConsole;

var htmlPath = process.env.SKILLPATH_HTML
  ? path.resolve(process.env.SKILLPATH_HTML)
  : path.resolve(__dirname, '..', 'index.html');
var errors = [];
var vc = new VirtualConsole();
vc.on('jsdomError', function (e) { errors.push(e.message); });
vc.on('error', function (m) { errors.push(String(m)); });

JSDOM.fromFile(htmlPath, {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse: function (window) {
    var mem = {};
    var storage = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; },
      clear: function () { mem = {}; }
    };
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  }
})
  .then(function (dom) {
    var w = dom.window;
    w.scrollTo = function () {};
    w.Element.prototype.scrollIntoView = function () {};
    w.alert = function () {};
    w.confirm = function () { return false; };

    return new Promise(function (resolve) {
      if (w.document.readyState === 'complete') return resolve(w);
      w.addEventListener('load', function () { resolve(w); });
    });
  })
  .then(function (w) {
    var doc = w.document;
    var main = doc.getElementById('main');
    var pass = 0, fail = 0;
    function check(name, cond, extra) {
      if (cond) { pass++; console.log('  PASS  ' + name); }
      else { fail++; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
    }
    function click(sel) {
      var e = doc.querySelector(sel);
      if (!e) throw new Error('missing element: ' + sel);
      e.click();
    }

    console.log('\n[产品首页]');
    check('标题正确', /SkillPath/.test(doc.title));
    check('首页默认可见', !doc.getElementById('landingView').hidden);
    check('首页 Hero 渲染', /别再按固定计划学习/.test(doc.getElementById('landingView').textContent));
    check('首页特性卡片 6 个', doc.querySelectorAll('.feat').length === 6);
    check('应用未登录时隐藏', doc.getElementById('appShell').hidden);

    console.log('\n[登录注册]');
    click('#btnLandingLogin');
    check('进入登录页', !doc.getElementById('authView').hidden && doc.getElementById('landingView').hidden);
    click('.auth-tab[data-auth-mode="register"]');
    check('切换到注册表单', !doc.getElementById('fieldName').hidden && !doc.getElementById('fieldPassword2').hidden);
    check('注册按钮文案更新', doc.getElementById('btnAuthSubmit').textContent === '注册并进入');
    click('.auth-tab[data-auth-mode="login"]');
    click('#btnAuthDemo');
    check('演示账号登录进入应用', !doc.getElementById('appShell').hidden && doc.getElementById('authView').hidden);
    check('用户昵称已显示', doc.getElementById('userName').textContent.length > 0);

    console.log('\n[登录后渲染]');
    check('默认进入学习总览', /学习总览|早上好|下午好|晚上好|中午好|夜深了/.test(main.textContent));
    click('.nav-item[data-stage="diagnostic"]');
    check('诊断题渲染 11 道', doc.querySelectorAll('.q-card').length === 11, String(doc.querySelectorAll('.q-card').length));
    check('侧栏掌握度 11 项', doc.querySelectorAll('.mini-row').length === 11);
    check('导航 7 个入口', doc.querySelectorAll('.nav-item').length === 7, String(doc.querySelectorAll('.nav-item').length));

    console.log('\n[诊断交互]');
    doc.querySelector('input[name="q-python-api"][value="1"]').checked = true;
    click('[data-action="diagnostic-submit"][data-id="python-api"]');
    check('答对后显示反馈', /回答正确/.test(main.textContent));
    check('答对后卡片标记已答', doc.querySelector('.q-card[data-qid="python-api"]').classList.contains('answered'));
    check('进度更新为 1/11', /1 \/ 11/.test(main.textContent));

    console.log('\n[阶段切换]');
    click('.nav-item[data-stage="path"]');
    check('图谱 SVG 渲染', !!doc.querySelector('.graph-svg'));
    check('图谱节点 11 个', doc.querySelectorAll('.graph-node').length === 11, String(doc.querySelectorAll('.graph-node').length));
    check('路径步骤渲染', doc.querySelectorAll('.step').length >= 10, String(doc.querySelectorAll('.step').length));
    check('重复跳过提示存在', /跳过/.test(main.textContent));

    click('.nav-item[data-stage="learn"]');
    check('学习页显示学习目标', /学习目标/.test(main.textContent));
    check('验证任务存在', !!doc.querySelector('[data-action^="submit-"]'));
    check('带引用材料渲染', doc.querySelectorAll('.cite').length >= 1);
    check('路径节点列表渲染', doc.querySelectorAll('.pick').length >= 10);
    check('AI 讲解生成入口存在', !!doc.querySelector('[data-action="generate-material"]'));
    check('RAG 检索问答入口存在', !!doc.getElementById('ragQuestion'));

    var explainId = w.eval("(window.SkillPathData.knowledgePoints.filter(function(n){return n.verify[0].type==='explain';})[0]||{}).id");
    click('[data-action="pick-node"][data-id="' + explainId + '"]');
    check('解释题量规渲染', /评分量规/.test(main.textContent));
    doc.getElementById('explainEditor').value = 'system 消息设定模型行为边界，user 消息承载当前输入。';
    click('[data-action="submit-explain"]');
    check('未连接代理时解释题仍可完成本地评分', /量规覆盖/.test(main.textContent));

    click('.nav-item[data-stage="review"]');
    check('复习页渲染', /复习队列/.test(main.textContent));
    check('错题本渲染', /错题本/.test(main.textContent));
    check('BKT 拟合入口存在', !!doc.querySelector('[data-action="fit"]'));

    click('.nav-item[data-stage="eval"]');
    check('评估页渲染', /掌握度预测准确率/.test(main.textContent));
    check('五项指标齐全', /任务通过率/.test(main.textContent) && /重复学习比例/.test(main.textContent) && /知识保持率/.test(main.textContent));

    console.log('\n[演示状态]');
    click('.nav-item[data-stage="diagnostic"]');
    click('[data-action="demo-seed"]');
    check('演示状态进入路径页', /依赖图驱动的动态路径/.test(main.textContent));
    check('演示状态跳过 4 个节点，路径缩短为 7 步', doc.querySelectorAll('.step').length === 7, String(doc.querySelectorAll('.step').length));
    check('演示状态暴露伪掌握断层', /伪掌握/.test(main.textContent));

    console.log('\n[AI 服务降级]');
    click('.nav-item[data-stage="learn"]');
    click('[data-action="generate-material"]');
    check('未连接代理时生成按钮给出明确提示', /请启动/.test(main.textContent));

    console.log('\n[设置与退出]');
    click('.nav-item[data-stage="settings"]');
    check('设置页渲染', /账号与设置/.test(main.textContent));
    check('目标编辑框存在', !!doc.getElementById('settingGoalTitle') && !!doc.getElementById('settingDeadline'));
    check('危险操作区存在', !!doc.querySelector('[data-action="clear-progress"]'));
    check('AI 服务设置卡片存在', !!doc.getElementById('aiEndpoint') && !!doc.getElementById('aiServiceStatus'));
    check('未连接时显示降级状态', /使用本地降级/.test(doc.getElementById('aiServiceStatus').textContent));
    doc.getElementById('settingGoalTitle').value = '三天掌握 Agent 开发';
    doc.getElementById('settingDeadline').value = '36';
    click('[data-action="save-goal"]');
    check('目标保存后侧栏更新', doc.getElementById('goalTitle').textContent === '三天掌握 Agent 开发');
    click('#userChip');
    check('用户菜单展开', !doc.getElementById('userMenu').hidden);
    click('#userMenu [data-action="logout"]');
    check('退出后回到首页', !doc.getElementById('landingView').hidden && doc.getElementById('appShell').hidden);

    console.log('\n[运行时错误]');
    check('无脚本运行错误', errors.length === 0, errors.join(' | '));

    console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
    process.exit(fail ? 1 : 0);
  })
  .catch(function (e) {
    console.error('冒烟测试异常：', e);
    process.exit(1);
  });
