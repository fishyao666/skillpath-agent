/* SkillPath - 本地账户与会话（原型级）
 * 注意：密码仅做非加密散列，用于演示交互，不具备生产安全性。
 * 生产环境应替换为服务端认证 + HTTPS + 加盐慢散列（Argon2/bcrypt）+ 会话令牌。
 * 全局命名空间：window.SkillPathAuth
 */
(function (global) {
  'use strict';

  var USERS_KEY = 'skillpath.users.v1';
  var SESSION_KEY = 'skillpath.session.v1';
  var STATE_PREFIX = 'skillpath.state.v1:';

  function store(storage) { return storage || global.localStorage; }

  /** 非加密散列，仅用于原型演示，防止明文出现在 localStorage */
  function hash(password) {
    var h = 5381;
    var s = String(password || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16) + '-' + s.length.toString(16);
  }

  function readUsers(storage) {
    try {
      var raw = store(storage).getItem(USERS_KEY);
      var users = raw ? JSON.parse(raw) : [];
      return Array.isArray(users) ? users : [];
    } catch (e) { return []; }
  }

  function writeUsers(users, storage) {
    try { store(storage).setItem(USERS_KEY, JSON.stringify(users)); return true; }
    catch (e) { return false; }
  }

  function validEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
  }

  function uid() {
    return 'u-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function publicUser(u) {
    if (!u) return null;
    return { id: u.id, name: u.name, email: u.email, createdAt: u.createdAt, isDemo: !!u.isDemo };
  }

  function findByEmail(email, storage) {
    var e = String(email || '').trim().toLowerCase();
    return readUsers(storage).filter(function (u) { return u.email.toLowerCase() === e; })[0] || null;
  }

  function register(input, storage) {
    var name = String(input.name || '').trim();
    var email = String(input.email || '').trim();
    var password = String(input.password || '');
    if (name.length < 2) return { ok: false, error: '昵称至少需要 2 个字符' };
    if (!validEmail(email)) return { ok: false, error: '请输入有效的邮箱地址' };
    if (password.length < 6) return { ok: false, error: '密码至少需要 6 位' };
    if (findByEmail(email, storage)) return { ok: false, error: '该邮箱已注册，请直接登录' };
    var user = { id: uid(), name: name, email: email, passwordHash: hash(password), createdAt: Date.now(), isDemo: false };
    var users = readUsers(storage);
    users.push(user);
    if (!writeUsers(users, storage)) return { ok: false, error: '本地存储不可用，无法完成注册' };
    setSession(user.id, storage);
    return { ok: true, user: publicUser(user) };
  }

  function login(input, storage) {
    var email = String(input.email || '').trim();
    var password = String(input.password || '');
    var user = findByEmail(email, storage);
    if (!user) return { ok: false, error: '账号不存在，请先注册' };
    if (user.passwordHash !== hash(password)) return { ok: false, error: '密码不正确' };
    setSession(user.id, storage);
    return { ok: true, user: publicUser(user) };
  }

  function setSession(id, storage) {
    try { store(storage).setItem(SESSION_KEY, JSON.stringify({ userId: id, at: Date.now() })); }
    catch (e) { /* ignore */ }
  }

  function current(storage) {
    try {
      var raw = store(storage).getItem(SESSION_KEY);
      if (!raw) return null;
      var id = JSON.parse(raw).userId;
      var user = readUsers(storage).filter(function (u) { return u.id === id; })[0] || null;
      return publicUser(user);
    } catch (e) { return null; }
  }

  function logout(storage) {
    try { store(storage).removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  /** 确保演示账号存在并返回可登录的账户信息 */
  function ensureDemo(storage) {
    var demo = findByEmail('demo@skillpath.cn', storage);
    if (!demo) {
      demo = { id: 'u-demo', name: '演示学习者', email: 'demo@skillpath.cn',
        passwordHash: hash('demo1234'), createdAt: Date.now(), isDemo: true };
      var users = readUsers(storage);
      users.push(demo);
      writeUsers(users, storage);
    }
    return { email: demo.email, password: 'demo1234' };
  }

  function stateKey(user) {
    return STATE_PREFIX + (user && user.id ? user.id : 'anonymous');
  }

  function listUsers(storage) {
    return readUsers(storage).map(publicUser);
  }

  function updateProfile(userId, patch, storage) {
    var users = readUsers(storage);
    var found = false;
    users.forEach(function (u) {
      if (u.id === userId) {
        if (patch.name && String(patch.name).trim().length >= 2) u.name = String(patch.name).trim();
        found = true;
      }
    });
    if (!found) return null;
    writeUsers(users, storage);
    return publicUser(users.filter(function (u) { return u.id === userId; })[0]);
  }

  global.SkillPathAuth = {
    USERS_KEY: USERS_KEY,
    SESSION_KEY: SESSION_KEY,
    STATE_PREFIX: STATE_PREFIX,
    hash: hash,
    validEmail: validEmail,
    register: register,
    login: login,
    logout: logout,
    current: current,
    ensureDemo: ensureDemo,
    stateKey: stateKey,
    listUsers: listUsers,
    updateProfile: updateProfile
  };
})(typeof window !== 'undefined' ? window : globalThis);
