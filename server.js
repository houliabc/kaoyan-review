'use strict';

/*
 * server.js —— 复盘 · 艾宾浩斯复习助手 后端（零依赖，仅用 Node 内置模块）。
 *
 * 整合了两块功能：
 *   1) 复盘（艾宾浩斯复习）：静态页面 + POST /api/save 写回 fupan.md + GET /api/data
 *   2) 文件共享 / 消息同步（局域网）：/share/ 页面 + /api/files、/api/upload 等接口
 *
 * 文件共享默认关闭，本地启动时用环境变量 ENABLE_SHARE=1 开启；
 * 服务器（公网）不开启，避免无鉴权的上传/删除接口暴露到公网。
 *
 * 启动：  node server.js                  （默认端口 8000，仅复盘）
 *         ENABLE_SHARE=1 node server.js   （复盘 + 文件共享）
 *         PORT=9000 node server.js        （自定义端口）
 */

var http = require('http');
var fs = require('fs');
var path = require('path');
var os = require('os');
var store = require('./store.js');

var ROOT = __dirname;
// 默认读写项目内的 data/fupan.md；可用环境变量 DATA_FILE 指向自己的 Markdown 文件
var DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'fupan.md');
var BACKUP_FILE = DATA_FILE + '.bak';
var HOST = process.env.HOST || '127.0.0.1';
var PORT = parseInt(process.env.PORT, 10) || 8000;

// 首次启动时创建数据目录和最小示例文件
try {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, '# 复盘记录\n\n', 'utf-8');
  }
} catch (e) {}

/* ================= 文件共享配置 ================= */
var ENABLE_SHARE = process.env.ENABLE_SHARE === '1';
var SHARE_PUBLIC_DIR = path.join(ROOT, 'share');       // 文件共享前端页面
var SHARE_DATA_DIR = path.join(ROOT, 'shared');        // 共享文件目录
var MSG_DIR = path.join(SHARE_DATA_DIR, '_messages');  // 消息图片
var MSG_DB = path.join(MSG_DIR, 'messages.json');      // 消息记录
var MAX_MESSAGES = 100;     // 最多保留消息条数
var MAX_TEXT_LEN = 10000;   // 单条文本最大长度

if (ENABLE_SHARE) {
  for (var d of [SHARE_DATA_DIR, MSG_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
  // 启动时清理上次残留的 .part 临时文件
  for (var dir of [SHARE_DATA_DIR, MSG_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (var f of fs.readdirSync(dir)) {
      if (f.endsWith('.part')) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} }
    }
  }
}

var MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.ico': 'image/x-icon'
};

function send(res, status, body, contentType) {
  res.writeHead(status, { 'Content-Type': contentType || 'application/json; charset=utf-8' });
  res.end(body);
}

function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');
}

// 读取请求体（Promise 版），limitBytes 超限时抛 too_large
function readBody(req, limitBytes) {
  return new Promise(function (resolve, reject) {
    var chunks = [];
    var size = 0;
    var settled = false;
    req.on('data', function (c) {
      size += c.length;
      if (limitBytes && size > limitBytes) {
        if (!settled) { settled = true; reject(new Error('too_large')); }
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () { if (!settled) { settled = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', function () { if (!settled) { settled = true; reject(new Error('read_error')); } });
  });
}

/* ================= 复盘：静态文件 ================= */
// 只放行前端所需文件，避免通过静态路由读取 server.js、data/fupan.md 等文件
var STATIC_FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
  '/marked.min.js': 'marked.min.js'
};

function serveStatic(reqPath, res) {
  var p;
  try {
    p = decodeURIComponent(reqPath);
  } catch (e) {
    send(res, 400, 'Bad Request', 'text/plain; charset=utf-8');
    return;
  }
  if (p === '') p = '/';

  var rel = STATIC_FILES[p];
  if (!rel) { send(res, 404, 'Not Found', 'text/plain; charset=utf-8'); return; }

  var filePath = path.join(ROOT, rel);
  fs.readFile(filePath, function (err, data) {
    if (err) { send(res, 404, 'Not Found', 'text/plain; charset=utf-8'); return; }
    var ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, MIME[ext] || 'application/octet-stream');
  });
}

/* ================= 复盘：保存接口 ================= */
async function handleSave(req, res) {
  var buf;
  try { buf = await readBody(req, 10 * 1024 * 1024); }
  catch (e) { json(res, 400, { ok: false, error: '读取请求失败' }); return; }

  var payload = null;
  try { payload = JSON.parse(buf.toString('utf-8')); } catch (e) { payload = null; }
  if (!payload) { json(res, 400, { ok: false, error: '请求体不是合法 JSON' }); return; }

  var month = parseInt(payload.month, 10);
  var day = parseInt(payload.day, 10);
  var heading = (payload.heading || '').toString().trim();
  var content = (payload.content || '').toString().trim();

  if (isNaN(month) || month < 1 || month > 12) { json(res, 400, { ok: false, error: '月份无效' }); return; }
  if (isNaN(day) || day < 1 || day > 31) { json(res, 400, { ok: false, error: '日期无效' }); return; }
  if (!content) { json(res, 400, { ok: false, error: '内容为空' }); return; }

  var block = '## ' + month + '.' + day + (heading ? heading : '') + '\n' + content;

  var text;
  try { text = fs.readFileSync(DATA_FILE, 'utf-8'); }
  catch (err) { json(res, 500, { ok: false, error: '读取数据文件失败：' + err.message }); return; }

  // 备份原文件（防误操作）
  fs.writeFile(BACKUP_FILE, text, 'utf-8', function () {});

  var updated = store.upsertEntry(text, month, day, block);
  try { fs.writeFileSync(DATA_FILE, updated, 'utf-8'); }
  catch (err2) { json(res, 500, { ok: false, error: '写入数据文件失败：' + err2.message }); return; }

  json(res, 200, { ok: true, month: month, day: day, backup: path.basename(BACKUP_FILE) });
}

/* ================= 文件共享：工具 ================= */
function getLocalIPs() {
  var result = [];
  var nets = os.networkInterfaces();
  for (var name of Object.keys(nets)) {
    for (var item of nets[name] || []) {
      if (item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')) {
        result.push(item.address);
      }
    }
  }
  return result;
}

// 清洗文件名：只保留纯文件名，去掉非法字符，杜绝路径穿越
// 注意：入参来自 url.searchParams.get('name')，已经做过一次 URL 解码，
// 这里不能再 decodeURIComponent，否则文件名含 % 会二次解码报错。
function sanitizeName(raw) {
  var name = path.basename(raw || '').replace(/[\\/:*?"<>|]/g, '_').trim();
  if (!name || name === '.' || name === '..' || name.startsWith('~')) return null;
  return name;
}

function safeJoin(baseDir, name) {
  var target = path.resolve(baseDir, name);
  if (target !== baseDir && !target.startsWith(baseDir + path.sep)) return null;
  return target;
}

// 同名自动加序号
function uniqueName(dir, name) {
  var candidate = name;
  var ext = path.extname(name);
  var stem = path.basename(name, ext);
  var i = 1;
  while (fs.existsSync(safeJoin(dir, candidate))) {
    candidate = stem + ' (' + (i++) + ')' + ext;
  }
  return candidate;
}

// 消息图片存储名加时间戳，保证每次上传文件名唯一。
// 目的：清空消息后目录变空，uniqueName 会退回原名，若同名 URL 命中浏览器缓存就会显示旧图；
// 加时间戳让 URL 永远不同，从根源避免缓存串图。
function stampName(name) {
  var ext = path.extname(name);
  var stem = path.basename(name, ext) || 'img';
  return stem + '-' + Date.now().toString(36) + ext;
}

/* ================= 文件共享：文件接口 ================= */
function handleList(res) {
  var files = fs.readdirSync(SHARE_DATA_DIR, { withFileTypes: true })
    .filter(function (d) { return d.isFile() && !d.name.endsWith('.part'); })
    .map(function (d) {
      var st = fs.statSync(path.join(SHARE_DATA_DIR, d.name));
      return { name: d.name, size: st.size, mtime: st.mtimeMs };
    })
    .sort(function (a, b) { return b.mtime - a.mtime; });
  json(res, 200, { files: files });
}

// 流式上传：先写 .part，完成后改名；出错/中断时清理 .part
function streamUpload(req, destPath) {
  return new Promise(function (resolve, reject) {
    var tmpPath = destPath + '.part';
    var ws = fs.createWriteStream(tmpPath);
    var settled = false;
    var cleanup = function () { try { fs.unlinkSync(tmpPath); } catch (e) {} };
    var fail = function (err) {
      if (settled) return;
      settled = true;
      ws.destroy();
      cleanup();
      reject(err);
    };
    req.on('error', fail);
    req.on('aborted', function () { fail(new Error('aborted')); });
    ws.on('error', fail);
    req.pipe(ws);
    ws.on('finish', function () {
      if (settled) return;
      settled = true;
      fs.rename(tmpPath, destPath, function (err) {
        if (err) { cleanup(); reject(err); return; }
        resolve(true);
      });
    });
  });
}

async function handleFileUpload(req, res, url) {
  var name = sanitizeName(url.searchParams.get('name'));
  if (!name) { json(res, 400, { error: '文件名无效' }); return; }
  var finalName = uniqueName(SHARE_DATA_DIR, name);
  await streamUpload(req, safeJoin(SHARE_DATA_DIR, finalName));
  json(res, 200, { ok: true, name: finalName });
}

function handleDownload(req, res, url) {
  var name = sanitizeName(url.searchParams.get('name'));
  if (!name) { json(res, 400, { error: '文件名无效' }); return; }
  var fp = safeJoin(SHARE_DATA_DIR, name);
  if (!fp || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
    json(res, 404, { error: '文件不存在' });
    return;
  }
  var stat = fs.statSync(fp);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': 'attachment; filename="download"; filename*=UTF-8\'\'' + encodeURIComponent(name)
  });
  fs.createReadStream(fp).pipe(res);
}

function handleFileDelete(res, url) {
  var name = sanitizeName(url.searchParams.get('name'));
  var fp = name && safeJoin(SHARE_DATA_DIR, name);
  if (!fp || !fs.existsSync(fp)) { json(res, 404, { error: '文件不存在' }); return; }
  fs.unlinkSync(fp);
  json(res, 200, { ok: true });
}

/* ================= 文件共享：消息同步（SSE） ================= */
var messages = [];
try {
  messages = JSON.parse(fs.readFileSync(MSG_DB, 'utf8'));
  if (!Array.isArray(messages)) messages = [];
  messages = messages.slice(-MAX_MESSAGES);
} catch (e) { messages = []; }

function saveMessages() {
  fs.writeFile(MSG_DB, JSON.stringify(messages), function () {});
}

var sseClients = new Set();

function sseBroadcast(msg) {
  var line = 'data: ' + JSON.stringify(msg) + '\n\n';
  for (var res of sseClients) {
    try { res.write(line); } catch (e) {}
  }
}

function handleSSE(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  sseClients.add(res);
  var timer = setInterval(function () { try { res.write(': ping\n\n'); } catch (e) {} }, 25000);
  req.on('close', function () { clearInterval(timer); sseClients.delete(res); });
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function pushMessage(msg) {
  messages.push(msg);
  if (messages.length > MAX_MESSAGES) messages = messages.slice(-MAX_MESSAGES);
  saveMessages();
  sseBroadcast(msg);
}

async function handleTextMessage(req, res) {
  var buf;
  try { buf = await readBody(req, MAX_TEXT_LEN); }
  catch (e) { json(res, 400, { error: '内容为空或过大' }); return; }
  var text = buf.toString('utf8').trim();
  if (!text) { json(res, 400, { error: '内容为空' }); return; }
  var msg = { id: newId(), kind: 'text', text: text.slice(0, MAX_TEXT_LEN), ts: Date.now() };
  pushMessage(msg);
  json(res, 200, { ok: true, id: msg.id });
}

async function handleImageMessage(req, res, url) {
  var name = sanitizeName(url.searchParams.get('name'));
  if (!name) { json(res, 400, { error: '文件名无效' }); return; }
  var finalName = stampName(name);
  await streamUpload(req, safeJoin(MSG_DIR, finalName));
  var msg = { id: newId(), kind: 'image', name: finalName, ts: Date.now() };
  pushMessage(msg);
  json(res, 200, { ok: true, id: msg.id, name: finalName });
}

async function handleImageReplace(req, res, url) {
  var id = url.searchParams.get('id') || '';
  var idx = messages.findIndex(function (m) { return m.id === id; });
  if (idx === -1) { json(res, 404, { error: '消息不存在' }); return; }
  var name = sanitizeName(url.searchParams.get('name'));
  if (!name) { json(res, 400, { error: '文件名无效' }); return; }
  var finalName = stampName(name);
  await streamUpload(req, safeJoin(MSG_DIR, finalName));
  var old = messages[idx];
  if (old.kind === 'image' && old.name && old.name !== finalName) {
    var ofp = safeJoin(MSG_DIR, old.name);
    if (ofp && fs.existsSync(ofp)) { try { fs.unlinkSync(ofp); } catch (e) {} }
  }
  var updated = { id: id, kind: 'image', name: finalName, ts: Date.now() };
  messages[idx] = updated;
  saveMessages();
  sseBroadcast({ id: id, kind: '_replace', msg: updated });
  json(res, 200, { ok: true, name: finalName });
}

function handleMessageFile(req, res, url) {
  var name = sanitizeName(url.searchParams.get('name'));
  var fp = name && safeJoin(MSG_DIR, name);
  if (!fp || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
    json(res, 404, { error: '图片不存在' });
    return;
  }
  var stat = fs.statSync(fp);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(fp).pipe(res);
}

function handleMessageDelete(res, url) {
  var id = url.searchParams.get('id') || '';
  var idx = messages.findIndex(function (m) { return m.id === id; });
  if (idx === -1) { json(res, 404, { error: '消息不存在' }); return; }
  var removed = messages.splice(idx, 1)[0];
  if (removed.kind === 'image') {
    var fp = safeJoin(MSG_DIR, removed.name);
    if (fp && fs.existsSync(fp)) { try { fs.unlinkSync(fp); } catch (e) {} }
  }
  saveMessages();
  sseBroadcast({ id: id, kind: '_delete' });
  json(res, 200, { ok: true });
}

function handleMessagesClear(res) {
  messages = [];
  saveMessages();
  for (var f of fs.readdirSync(MSG_DIR)) {
    if (f === 'messages.json') continue;
    try { fs.unlinkSync(path.join(MSG_DIR, f)); } catch (e) {}
  }
  sseBroadcast({ kind: '_clear' });
  json(res, 200, { ok: true });
}

/* ================= 文件共享：静态页面 ================= */
function serveShareStatic(res, urlPath) {
  var rel;
  try { rel = decodeURIComponent(urlPath.split('?')[0]); }
  catch (e) { res.writeHead(400); return res.end('Bad Request'); }
  var sub = rel.replace(/^\/share\/?/, '');
  if (sub === '' || sub === '/') sub = '/index.html';
  var filePath = path.resolve(SHARE_PUBLIC_DIR, '.' + sub);
  if (filePath !== SHARE_PUBLIC_DIR && !filePath.startsWith(SHARE_PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(filePath).pipe(res);
}

/* ================= 路由 & 启动 ================= */
var server = http.createServer(async function (req, res) {
  var url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch (e) { json(res, 400, { error: 'Bad Request' }); return; }
  var p = url.pathname;

  try {
    /* ---- 复盘 API ---- */
    if (req.method === 'POST' && p === '/api/save') { await handleSave(req, res); return; }
    if (req.method === 'GET' && p === '/api/health') {
      json(res, 200, { ok: true, dataFile: path.basename(DATA_FILE), share: ENABLE_SHARE });
      return;
    }
    if (req.method === 'GET' && p === '/api/data') {
      fs.readFile(DATA_FILE, 'utf-8', function (err, text) {
        if (err) { json(res, 500, { ok: false, error: '读取数据文件失败：' + err.message }); return; }
        send(res, 200, text, 'text/markdown; charset=utf-8');
      });
      return;
    }

    /* ---- 文件共享 API（仅 ENABLE_SHARE 开启时）---- */
    if (ENABLE_SHARE) {
      if (p === '/api/info' && req.method === 'GET') { json(res, 200, { ips: getLocalIPs(), port: PORT }); return; }
      if (p === '/api/files' && req.method === 'GET') { handleList(res); return; }
      if (p === '/api/upload' && req.method === 'POST') { await handleFileUpload(req, res, url); return; }
      if (p === '/api/download' && req.method === 'GET') { handleDownload(req, res, url); return; }
      if (p === '/api/delete' && req.method === 'DELETE') { handleFileDelete(res, url); return; }
      if (p === '/api/events' && req.method === 'GET') { handleSSE(req, res); return; }
      if (p === '/api/messages' && req.method === 'GET') { json(res, 200, { messages: messages }); return; }
      if (p === '/api/message/text' && req.method === 'POST') { await handleTextMessage(req, res); return; }
      if (p === '/api/message/image' && req.method === 'POST') { await handleImageMessage(req, res, url); return; }
      if (p === '/api/message/replace' && req.method === 'POST') { await handleImageReplace(req, res, url); return; }
      if (p === '/api/message/file' && req.method === 'GET') { handleMessageFile(req, res, url); return; }
      if (p === '/api/message/delete' && req.method === 'DELETE') { handleMessageDelete(res, url); return; }
      if (p === '/api/messages/clear' && req.method === 'POST') { handleMessagesClear(res); return; }
    }

    /* ---- 静态文件 ---- */
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (ENABLE_SHARE && (p === '/share' || p.indexOf('/share/') === 0)) {
        serveShareStatic(res, p);
        return;
      }
      serveStatic(p, res);
      return;
    }

    json(res, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    if (err && err.message === 'too_large') { json(res, 413, { error: '内容过大' }); return; }
    json(res, 500, { error: String(err && err.message || err) });
  }
});

server.on('error', function (err) {
  if (err.code === 'EADDRINUSE') {
    console.log('\n[错误] 端口 ' + PORT + ' 已被占用，可执行 set PORT=9000 && node server.js 换端口');
  } else {
    console.log('[错误]', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, function () {
  console.log('复盘·艾宾浩斯复习助手 已启动： http://localhost:' + PORT + '  （监听 ' + HOST + ':' + PORT + '）');
  console.log('数据文件：' + DATA_FILE + '  （每次保存会先备份为 .bak）');
  if (ENABLE_SHARE) {
    var ips = getLocalIPs();
    console.log('文件共享已开启： http://localhost:' + PORT + '/share/');
    if (ips.length) {
      console.log('  手机访问（需连同一 Wi-Fi）：');
      ips.forEach(function (ip) { console.log('    http://' + ip + ':' + PORT + '/share/'); });
    }
  }
});
