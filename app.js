(function () {
  'use strict';

  /* ================= 常量 ================= */
  var LS_KEYS = {
    intervals: 'review.intervals',
    year: 'review.year',
    md: 'review.md',
    mdSource: 'review.mdSource',
    theme: 'review.theme',
    done: 'review.done',
    countdownTitle: 'review.countdown.title',
    countdownDate: 'review.countdown.date',
    greet: 'review.greet',
    greetText: 'review.greetText'
  };
  // 旧版（最初叫「考研复盘」时）使用的存储键：首次加载自动迁移到新键，保留原有设置与打卡记录
  var LEGACY_LS_KEYS = {
    intervals: 'kaoyan.intervals',
    year: 'kaoyan.year',
    md: 'kaoyan.md',
    mdSource: 'kaoyan.mdSource',
    theme: 'kaoyan.theme',
    done: 'kaoyan.done',
    countdownTitle: 'kaoyan.countdown.title',
    countdownDate: 'kaoyan.countdown.date',
    greet: 'kaoyan.greet',
    greetText: 'kaoyan.greetText'
  };
  Object.keys(LS_KEYS).forEach(function (name) {
    try {
      if (localStorage.getItem(LS_KEYS[name]) === null) {
        var legacy = localStorage.getItem(LEGACY_LS_KEYS[name]);
        if (legacy !== null) localStorage.setItem(LS_KEYS[name], legacy);
      }
    } catch (e) { /* 忽略隐私模式等异常 */ }
  });
  var DEFAULT_INTERVALS = '30, 15, 7, 4, 2, 1'; // 经典艾宾浩斯：第 1、2、4、7、15、30 天
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var DATA_FILE = '不断复习复盘.md';  // 仅作提示文案；实际数据经 /api/data 读写原始文件
  // 每日鼓励语：核心句固定（可自定义），下面是从中随机抽取一句的补充语库
  var GREET_CORE_DEFAULT = '今天又将是美好的一天，我又将高效地完成目标';
  var GREET_EXTRA = [
    '日拱一卒，功不唐捐。',
    '复盘不是负担，是你离目标更近的一小步。',
    '别想太远，专注今天这几篇复盘，就已经赢过昨天了。',
    '坚持本身，就是最大的天赋。',
    '你走的每一步，都算数。',
    '把每一次复盘做好，时间会给你答案。',
    '慢慢来，比较快。',
    '现在流下的每一滴汗，都会在关键时刻变成底气。',
    '稳住心态，按计划走，剩下的交给时间。',
    '今天的你，正在成为明天想成为的样子。',
    '不积跬步，无以至千里；不积小流，无以成江海。',
    '所有的努力都不会白费，只是结果需要时间。',
    '别拿今天的懒惰，去换明天的遗憾。',
    '每一个早起的清晨，都是对未来的投票。',
    '最难的不是坚持，而是坚持到看见结果之前。',
    '你认真学过的每一样东西，都会在将来派上用场。',
    '与其焦虑未来，不如专注当下这一页。',
    '自律的痛是暂时的，后悔的痛是一辈子的。',
    '种一棵树最好的时间是十年前，其次是现在。',
    '乾坤未定，你我皆是黑马。'
  ];

  // 手写的“复习清单”行（如 29-14-22-25-27 / 18-26-29-1： / ~~31-8-11-13~~），现在由网站自动计算，忽略它们
  var MANUAL_LIST_RE = /^\s*(?:~~)?\s*\d{1,2}(-\d{1,2}){2,7}[：:]?\s*(?:~~)?\s*$/;

  /* ================= 状态 ================= */
  var entries = [];      // { year, month, day, date:Date, heading, md }
  var currentMd = '';    // 当前原始 md 文本
  var editing = { month: 0, day: 0 };  // 当前正在编辑的日期
  var pendingScrollIndex = null;  // 完成操作后要滚动到的卡片索引
  var pendingCards = [];      // 当前待复习卡片列表 {month, day}，供侧边悬浮编辑按钮定位
  var currentCardIndex = -1;  // 当前正在阅读的卡片索引（侧边悬浮按钮编辑目标）

  function $(id) { return document.getElementById(id); }

  /* ================= 工具 ================= */
  function pad(n) { return String(n).padStart(2, '0'); }
  function toDateStr(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function parseDateStr(s) {
    var p = s.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
  }
  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear()
      && a.getMonth() === b.getMonth()
      && a.getDate() === b.getDate();
  }
  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function store(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 忽略隐私模式等异常 */ }
  }

  /* ================= 完成状态 ================= */
  // 完成记录存 localStorage：key = 复习日|目标日（如 2026-08-29|7-30）
  function getDoneMap() {
    try { return JSON.parse(localStorage.getItem(LS_KEYS.done) || '{}'); } catch (e) { return {}; }
  }
  function doneKey(selDate, targetDate) {
    return toDateStr(selDate) + '|' + (targetDate.getMonth() + 1) + '-' + targetDate.getDate();
  }
  function isDone(selDate, targetDate) {
    return !!getDoneMap()[doneKey(selDate, targetDate)];
  }
  function setDone(selDate, targetDate, done) {
    var m = getDoneMap();
    var k = doneKey(selDate, targetDate);
    if (done) m[k] = true; else delete m[k];
    try { localStorage.setItem(LS_KEYS.done, JSON.stringify(m)); } catch (e) {}
  }

  /* ================= Markdown 解析 ================= */
  function parseMarkdown(md) {
    var lines = md.split(/\r?\n/);
    var res = [];
    var curMonth = null;
    var cur = null;

    var dayRe = /^##\s*(\d{1,2})\.(\d{1,2})\s*(.*)$/;
    var monthRe = /^#\s*(\d{1,2})\s*月\s*$/;

    function flush() {
      if (cur) {
        res.push({ month: cur.month, day: cur.day, heading: cur.heading, md: cur.lines.join('\n') });
        cur = null;
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m = line.match(monthRe);
      if (m) { flush(); curMonth = parseInt(m[1], 10); continue; }
      var d = line.match(dayRe);
      if (d && curMonth !== null) {
        flush();
        cur = {
          month: parseInt(d[1], 10),
          day: parseInt(d[2], 10),
          heading: (d[3] || '').trim(),
          lines: []
        };
        continue;
      }
      if (cur) {
        // 跳过手写复习清单行
        if (MANUAL_LIST_RE.test(line)) continue;
        cur.lines.push(line);
      }
      // 其它（月份标题之前的总纲/武功/炒等）不纳入每日记录
    }
    flush();
    return res;
  }

  function buildEntries(parsed, year) {
    return parsed.map(function (p) {
      return {
        year: year,
        month: p.month,
        day: p.day,
        date: new Date(year, p.month - 1, p.day, 12, 0, 0),
        heading: p.heading,
        md: p.md
      };
    });
  }

  /* ================= 设置读写 ================= */
  function getIntervals() {
    var raw = $('intervalInput').value;
    var arr = raw.split(/[,，、\s]+/).map(function (s) { return parseInt(s, 10); })
      .filter(function (n) { return !isNaN(n) && n >= 0; });
    var uniq = [];
    arr.forEach(function (n) { if (uniq.indexOf(n) < 0) uniq.push(n); });
    uniq.sort(function (a, b) { return b - a; });
    return uniq;
  }
  function getYear() {
    var y = parseInt($('yearInput').value, 10);
    return isNaN(y) ? new Date().getFullYear() : y;
  }

  /* ================= 查询 ================= */
  function entryAt(date) {
    for (var i = 0; i < entries.length; i++) {
      if (sameDay(entries[i].date, date)) return entries[i];
    }
    return null;
  }

  /* ================= Markdown 渲染 ================= */
  var markedConfigured = false;
  function renderMd(md) {
    if (window.marked && typeof window.marked.parse === 'function') {
      try {
        if (!markedConfigured) {
          markedConfigured = true;
          // 禁用斜体：把 *斜体* / _斜体_ 转成普通文本，原样保留星号/下划线；
          // 加粗 **加粗** 不受影响。反斜杠转义（\* \_ \# 等）由 marked 原生支持。
          window.marked.use({
            walkTokens: function (token) {
              if (token.type === 'em') {
                token.type = 'text';
                token.text = token.raw;
              }
            }
          });
        }
        return window.marked.parse(md, { breaks: true, gfm: true });
      } catch (e) { /* 回退 */ }
    }
    return escapeHtml(md).replace(/\n/g, '<br>');
  }

  /* ================= 渲染页面 ================= */
  function render() {
    var selDate = parseDateStr($('datePicker').value);
    var intervals = getIntervals();
    var year = getYear();

    var targets = intervals.map(function (n) {
      var t = new Date(selDate);
      t.setDate(t.getDate() - n);
      return { n: n, date: t, entry: entryAt(t), done: isDone(selDate, t) };
    });

    var pending = targets.filter(function (t) { return !t.done; });
    var doneList = targets.filter(function (t) { return t.done; });
    var withContent = targets.filter(function (t) { return t.entry; }).length;

    // 摘要
    var summary = $('summary');
    var inner = document.createElement('div');
    inner.className = 'summary-inner';

    var chipsHtml = pending.map(function (t, i) {
      return '<a href="#card-' + i + '">前' + t.n + '天 ' + (t.date.getMonth() + 1) + '/' + t.date.getDate() + '</a>';
    }).join('');

    var doneChipsHtml = doneList.map(function (t) {
      return '<a href="#" class="undo-chip" data-m="' + (t.date.getMonth() + 1) + '" data-d="' + t.date.getDate() + '" title="点击撤销完成">↩ ' + (t.date.getMonth() + 1) + '/' + t.date.getDate() + '</a>';
    }).join('');

    inner.innerHTML =
      '<strong>' + toDateStr(selDate) + '（' + WEEK[selDate.getDay()] + '）</strong>' +
      ' · 待复习 <em>' + pending.length + '</em> 个（有记录 ' + withContent + ' 个）' +
      (doneList.length ? ' · 已完成 ' + doneList.length + ' 个' : '') +
      '<span class="date-chips">' + chipsHtml + '</span>' +
      (doneList.length ? '<span class="done-chips">' + doneChipsHtml + '</span>' : '');

    summary.innerHTML = '';
    summary.appendChild(inner);

    // 撤销完成（点已完成 chip）
    inner.querySelectorAll('.undo-chip').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var m = parseInt(a.getAttribute('data-m'), 10);
        var d = parseInt(a.getAttribute('data-d'), 10);
        setDone(selDate, new Date(year, m - 1, d, 12, 0, 0), false);
        render();
      });
    });

    // 卡片
    var cardsEl = $('cards');
    cardsEl.innerHTML = '';

    if (intervals.length === 0) {
      $('toc').innerHTML = '';
      cardsEl.innerHTML = '<div class="empty">请先在「设置」里填写复习间隔，例如：30, 15, 7, 4, 2, 1</div>';
      hideFloatingEdit();
      return;
    }

    // 目录导航
    renderToc(pending);

    if (pending.length === 0) {
      cardsEl.innerHTML = '<div class="empty">🎉 今天的复习任务全部完成！</div>';
      hideFloatingEdit();
      if (pendingScrollIndex != null) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        pendingScrollIndex = null;
      }
      return;
    }

    pendingCards = [];
    pending.forEach(function (t, i) {
      pendingCards.push({ month: t.date.getMonth() + 1, day: t.date.getDate() });
      var has = !!t.entry;
      var card = document.createElement('article');
      card.className = 'card';
      card.id = 'card-' + i;
      card.setAttribute('data-card-index', i);

      var head = document.createElement('div');
      head.className = 'card-head';
      var dateLabel = (t.date.getMonth() + 1) + '/' + t.date.getDate() + ' ' + WEEK[t.date.getDay()];
      var tag = (has && t.entry.heading) ? '<span class="card-tag">' + escapeHtml(t.entry.heading) + '</span>' : '';
      head.innerHTML =
        '<div class="card-title">' +
        '<span class="dot ' + (has ? 'has' : 'miss') + '"></span>' +
        '<span class="day-no">前 ' + t.n + ' 天</span>' +
        '<span class="card-date">' + dateLabel + '</span>' + tag +
        '</div>';

      var right = document.createElement('div');
      right.className = 'card-actions';
      if (has) {
        var editBtn = document.createElement('button');
        editBtn.className = 'btn ghost icon card-edit';
        editBtn.title = '编辑这一天';
        editBtn.textContent = '✏️';
        (function (mm, dd) {
          editBtn.addEventListener('click', function () { openEditModal(mm, dd); });
        })(t.date.getMonth() + 1, t.date.getDate());
        right.appendChild(editBtn);
      }
      var doneBtn = document.createElement('button');
      doneBtn.className = 'btn ghost icon card-done';
      doneBtn.title = '标记为已完成';
      doneBtn.textContent = '✅';
      (function (td) {
        doneBtn.addEventListener('click', function () {
          setDone(selDate, td, true);
          pendingScrollIndex = i;  // 完成后跳到下一个待复习卡片
          render();
        });
      })(t.date);
      right.appendChild(doneBtn);
      head.appendChild(right);

      card.appendChild(head);

      var body = document.createElement('div');
      body.className = 'card-body markdown';
      if (has) {
        body.innerHTML = renderMd(t.entry.md);
      } else {
        body.innerHTML = '<p class="missing">这一天没有复盘记录。</p>';
      }
      card.appendChild(body);

      // 底部操作栏：编辑（有记录时）+ 完成，读完内容直接点，不用回到卡片顶部
      var foot = document.createElement('div');
      foot.className = 'card-foot';
      if (has) {
        var editFootBtn = document.createElement('button');
        editFootBtn.className = 'btn ghost card-edit-foot';
        editFootBtn.title = '编辑这一天';
        editFootBtn.textContent = '✏️';
        (function (mm, dd) {
          editFootBtn.addEventListener('click', function () { openEditModal(mm, dd); });
        })(t.date.getMonth() + 1, t.date.getDate());
        foot.appendChild(editFootBtn);
      }
      var doneFootBtn = document.createElement('button');
      doneFootBtn.className = 'btn card-done-foot';
      doneFootBtn.title = '标记为已完成';
      doneFootBtn.textContent = '✅';
      (function (td) {
        doneFootBtn.addEventListener('click', function () {
          setDone(selDate, td, true);
          pendingScrollIndex = i;  // 完成后跳到下一个待复习卡片
          render();
        });
      })(t.date);
      foot.appendChild(doneFootBtn);
      card.appendChild(foot);

      cardsEl.appendChild(card);
    });

    setupTocHighlight();
    updateFloatingEdit();

    // 完成操作后：滚动到下一个待复习卡片（偏移避开 sticky 目录条）
    if (pendingScrollIndex != null) {
      var targetCard = document.querySelector('#cards .card[data-card-index="' + pendingScrollIndex + '"]');
      var top = 0;
      if (targetCard) {
        top = targetCard.getBoundingClientRect().top + window.pageYOffset - 64;
      }
      window.scrollTo({ top: top, behavior: 'smooth' });
      pendingScrollIndex = null;
    }
  }

  /* ================= 目录导航 ================= */
  function renderToc(items) {
    var toc = $('toc');
    toc.innerHTML = '';
    if (items.length === 0) {
      toc.innerHTML = '<div class="toc-title">目录</div><div class="toc-empty">今日已完成 🎉</div>';
      return;
    }
    var title = document.createElement('div');
    title.className = 'toc-title';
    title.textContent = '目录';
    toc.appendChild(title);
    items.forEach(function (t, i) {
      var a = document.createElement('a');
      a.className = 'toc-item';
      a.href = '#card-' + i;
      a.setAttribute('data-index', i);
      a.innerHTML = '<span class="toc-no">前 ' + t.n + ' 天</span>' +
        '<span class="toc-date">' + (t.date.getMonth() + 1) + '/' + t.date.getDate() + '</span>';
      toc.appendChild(a);
    });
  }

  function setupTocHighlight() {
    if (!('IntersectionObserver' in window)) return;
    var cards = document.querySelectorAll('#cards .card[data-card-index]');
    var links = document.querySelectorAll('.toc-item[data-index]');
    if (!cards.length || !links.length) return;
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          var idx = en.target.getAttribute('data-card-index');
          links.forEach(function (l) {
            l.classList.toggle('active', l.getAttribute('data-index') === idx);
          });
        }
      });
    }, { rootMargin: '-35% 0px -55% 0px', threshold: 0 });
    cards.forEach(function (c) { obs.observe(c); });
  }

  /* ================= 侧边悬浮编辑 ================= */
  function currentReadingIndex() {
    var cards = document.querySelectorAll('#cards .card[data-card-index]');
    if (!cards.length) return -1;
    var markLine = window.innerHeight * 0.4;
    var idx = -1;
    // 1) 阅读线落在某张卡片内 → 就是它
    cards.forEach(function (c) {
      var r = c.getBoundingClientRect();
      if (r.top <= markLine && r.bottom >= markLine) idx = parseInt(c.getAttribute('data-card-index'), 10);
    });
    if (idx !== -1) return idx;
    // 2) 阅读线落在卡片之间 → 取阅读线上方最后一张
    cards.forEach(function (c) {
      var r = c.getBoundingClientRect();
      if (r.top <= markLine) idx = parseInt(c.getAttribute('data-card-index'), 10);
    });
    if (idx !== -1) return idx;
    // 3) 页面顶部（所有卡片都在阅读线下方）→ 第一张
    return 0;
  }
  function updateFloatingEdit() {
    var btn = $('floatingEditBtn');
    if (!btn) return;
    var idx = currentReadingIndex();
    currentCardIndex = idx;
    if (idx >= 0 && pendingCards[idx]) {
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }
  }
  function hideFloatingEdit() {
    currentCardIndex = -1;
    var btn = $('floatingEditBtn');
    if (btn) btn.classList.add('hidden');
  }
  // 回到顶部按钮：滚动超过一定距离才显示
  function updateBackTop() {
    var btn = $('backTopBtn');
    if (!btn) return;
    if (window.pageYOffset > 400) btn.classList.remove('hidden');
    else btn.classList.add('hidden');
  }

  /* ================= 数据加载 ================= */
  function applyData(text, source) {
    currentMd = text;
    entries = buildEntries(parseMarkdown(text), getYear());
    setDataStatus(source, entries.length);
    render();
  }

  function setDataStatus(source, count) {
    $('dataStatus').textContent = '数据源：' + source + ' · 已解析 ' + count + ' 条每日记录';
  }

  function loadFromServer() {
    return fetch('/api/data', { cache: 'no-store' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.text();
      })
      .then(function (text) {
        // 内容变化才重新解析渲染（避免定时轮询时无谓刷新、丢失交互状态）
        if (text !== currentMd) {
          applyData(text, '数据文件 ' + DATA_FILE);
        }
        return true;
      })
      .catch(function () { return false; });
  }

  function loadFromCache() {
    var cached = localStorage.getItem(LS_KEYS.md);
    if (cached) {
      applyData(cached, localStorage.getItem(LS_KEYS.mdSource) || '本地缓存');
      return true;
    }
    return false;
  }

  function onFile(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      var text = String(e.target.result);
      store(LS_KEYS.md, text);
      store(LS_KEYS.mdSource, '本地上传：' + file.name);
      applyData(text, '本地上传：' + file.name);
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ================= 主题 ================= */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    store(LS_KEYS.theme, t);
    $('themeToggle').textContent = t === 'dark' ? '☀️' : '🌙';
  }
  function toggleTheme() {
    var cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  }

  /* ================= 目标倒计时 ================= */
  function getCountdownTitle() {
    return localStorage.getItem(LS_KEYS.countdownTitle) || '目标日';
  }
  function renderCountdown() {
    var title = getCountdownTitle();
    var dateStr = localStorage.getItem(LS_KEYS.countdownDate);
    var el = $('countdown');
    if (!el) return;
    if (!dateStr) {
      el.innerHTML = '<span class="cd-hint">⏳ 未设置倒计时目标（在「设置」里配置）</span>';
      return;
    }
    var target = parseDateStr(dateStr);
    target.setHours(0, 0, 0, 0);  // 对齐零点，避免 parseDateStr 的中午 12 点造成半天误差
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var days = Math.round((target - today) / 86400000);
    if (days > 0) {
      el.innerHTML = '⏳ 距离 <b>' + escapeHtml(title) + '</b> 还有 <span class="cd-days">' + days + '</span> 天';
    } else if (days === 0) {
      el.innerHTML = '🎉 今天是 <b>' + escapeHtml(title) + '</b>！';
    } else {
      el.innerHTML = '<b>' + escapeHtml(title) + '</b> 已过去 ' + (-days) + ' 天';
    }
  }
  function calcTargetFromDays() {
    var days = parseInt($('countdownDays').value, 10);
    if (isNaN(days) || days < 0) { alert('请输入正确的剩余天数'); return; }
    var target = new Date();
    target.setDate(target.getDate() + days);
    var ds = toDateStr(target);
    $('countdownDate').value = ds;
    localStorage.setItem(LS_KEYS.countdownDate, ds);
    var title = $('countdownTitle').value.trim();
    if (title) localStorage.setItem(LS_KEYS.countdownTitle, title);
    renderCountdown();
  }

  /* ================= 每日鼓励弹窗 ================= */
  function closeGreet() {
    $('greetModal').classList.add('hidden');
    // 关闭每日提醒后回到今天：确保每天第一次打开都定位到今天，而不是停留在上次的日期
    $('datePicker').value = toDateStr(new Date());
    render();
  }
  function getGreetCore() {
    return localStorage.getItem(LS_KEYS.greetText) || GREET_CORE_DEFAULT;
  }
  function checkGreet() {
    var today = toDateStr(new Date());
    // 每天第一次打开才弹，刷新/再开不重复
    if (localStorage.getItem(LS_KEYS.greet) === today) return;
    localStorage.setItem(LS_KEYS.greet, today);

    // 弹出前先把日期拉回今天（浏览器可能在上次刷新时恢复了旧日期）
    $('datePicker').value = today;

    // 核心句（可自定义）+ 随机一句补充语
    $('greetCore').textContent = getGreetCore();
    $('greetExtra').textContent = GREET_EXTRA[Math.floor(Math.random() * GREET_EXTRA.length)];

    // 附带目标倒计时（若已设置）
    var cdEl = $('greetCountdown');
    var dateStr = localStorage.getItem(LS_KEYS.countdownDate);
    if (dateStr) {
      var target = parseDateStr(dateStr); target.setHours(0, 0, 0, 0);
      var now = new Date(); now.setHours(0, 0, 0, 0);
      var days = Math.round((target - now) / 86400000);
      var title = getCountdownTitle();
      if (days > 0) cdEl.textContent = '距离「' + title + '」还有 ' + days + ' 天';
      else if (days === 0) cdEl.textContent = '今天就是「' + title + '」，全力以赴！';
      else cdEl.textContent = '';
    } else {
      cdEl.textContent = '';
    }
    $('greetModal').classList.remove('hidden');
  }

  /* ================= 新增复盘 ================= */
  function openAddModal() {
    $('addDate').value = toDateStr(new Date());
    syncAddWithDate();
    $('addModal').classList.remove('hidden');
    setTimeout(function () { $('addText').focus(); }, 50);
  }
  // 打开/切换日期时：当天已有内容就预填显示（充当“修改”），没有才是真正的新增
  function syncAddWithDate() {
    var d = parseDateStr($('addDate').value);
    var e = entryAt(d);
    if (e) {
      $('addText').value = e.md.replace(/^\s+|\s+$/g, '');
      $('addHint').textContent = '该天已有内容，已在下面显示，可直接修改后保存（保存会覆盖原内容）';
    } else {
      $('addText').value = '';
      $('addHint').textContent = '';
    }
  }
  function closeAddModal() {
    $('addModal').classList.add('hidden');
  }

  // 从粘贴内容里识别 "## 8.29" / "## 8.29——倒计时112天" 这样的标题
  function parsePastedDate(text) {
    var m = text.match(/^##\s*(\d{1,2})\.(\d{1,2})\s*([^\r\n]*)/);
    if (m) {
      return {
        month: parseInt(m[1], 10),
        day: parseInt(m[2], 10),
        heading: m[3].trim(),
        body: text.slice(m[0].length).trim()
      };
    }
    return null;
  }

  function doSave() {
    var raw = $('addText').value.trim();
    if (!raw) { $('addHint').textContent = '请先填写复盘内容'; return; }

    var month, day, heading, content;
    var p = parsePastedDate(raw);
    if (p) {
      month = p.month; day = p.day; heading = p.heading; content = p.body;
    } else {
      var d = parseDateStr($('addDate').value);
      month = d.getMonth() + 1; day = d.getDate(); heading = ''; content = raw;
    }
    if (!content) { $('addHint').textContent = '内容为空'; return; }

    $('addHint').textContent = '正在保存…';
    fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: month, day: day, heading: heading, content: content })
    }).then(function (resp) {
      return resp.json().catch(function () { return { ok: false, error: '响应异常' }; });
    }).then(function (r) {
      if (r && r.ok) {
        $('addHint').textContent = '已保存 ' + month + '月' + day + '日（已自动备份）';
        loadFromServer();
      } else {
        $('addHint').textContent = '保存失败：' + (r && r.error ? r.error : '未知错误');
      }
    }).catch(function () {
      $('addHint').textContent = '保存失败（需要后端）：请用 node server.js 启动后访问 http://localhost:8000';
    });
  }

  /* ================= 编辑复盘 ================= */
  function openEditModal(month, day) {
    var e = entryAt(new Date(getYear(), month - 1, day, 12, 0, 0));
    editing = { month: month, day: day };
    $('editDate').value = month + ' 月 ' + day + ' 日';
    $('editHeading').value = e ? (e.heading || '') : '';
    $('editText').value = e ? e.md.replace(/^\s+|\s+$/g, '') : '';
    $('editHint').textContent = '';
    $('editModal').classList.remove('hidden');
    setTimeout(function () { $('editText').focus(); }, 50);
  }
  function closeEditModal() {
    $('editModal').classList.add('hidden');
  }
  function doEditSave() {
    var content = $('editText').value.trim();
    if (!content) { $('editHint').textContent = '内容为空'; return; }
    var heading = $('editHeading').value.trim();
    $('editHint').textContent = '正在保存…';
    fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: editing.month, day: editing.day, heading: heading, content: content })
    }).then(function (resp) {
      return resp.json().catch(function () { return { ok: false, error: '响应异常' }; });
    }).then(function (r) {
      if (r && r.ok) {
        $('editHint').textContent = '已保存修改（已自动备份）';
        loadFromServer();
      } else {
        $('editHint').textContent = '保存失败：' + (r && r.error ? r.error : '未知错误');
      }
    }).catch(function () {
      $('editHint').textContent = '保存失败（需要后端）：请用 node server.js 启动后访问 http://localhost:8000';
    });
  }

  /* ================= Markdown 编辑辅助 ================= */
  function wrapSelection(ta, prefix, suffix, placeholder) {
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var selected = ta.value.substring(start, end);
    var text = selected || placeholder;
    var replacement = prefix + text + suffix;
    // 用 execCommand 插入，保留浏览器撤销历史（Ctrl+Z 可撤销、Ctrl+Y 可重做）
    ta.setSelectionRange(start, end);
    document.execCommand('insertText', false, replacement);
    ta.setSelectionRange(start + prefix.length, start + prefix.length + text.length);
    ta.focus();
  }
  function linePrefix(ta, prefix) {
    var start = ta.selectionStart;
    var lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    ta.setSelectionRange(lineStart, lineStart);
    document.execCommand('insertText', false, prefix);
    ta.selectionStart = ta.selectionEnd = start + prefix.length;
    ta.focus();
  }
  function applyMd(ta, type) {
    if (!ta) return;
    switch (type) {
      case 'bold': wrapSelection(ta, '**', '**', '加粗文字'); break;
      case 'italic': wrapSelection(ta, '*', '*', '斜体文字'); break;
      case 'strike': wrapSelection(ta, '~~', '~~', '删除线文字'); break;
      case 'code': wrapSelection(ta, '`', '`', '代码'); break;
      case 'link': wrapSelection(ta, '[', '](url)', '链接文字'); break;
      case 'ul': linePrefix(ta, '- '); break;
      case 'ol': linePrefix(ta, '1. '); break;
    }
  }
  function applyColor(ta, color) {
    if (!ta) return;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var selected = ta.value.substring(start, end);
    var text = selected || '彩色文字';
    var prefix = '<span style="color: ' + color + ';">';
    var suffix = '</span>';
    // 用 execCommand 插入，保留浏览器撤销历史（Ctrl+Z 可撤销）
    ta.setSelectionRange(start, end);
    document.execCommand('insertText', false, prefix + text + suffix);
    ta.setSelectionRange(start + prefix.length, start + prefix.length + text.length);
    ta.focus();
  }
  function bindMdShortcuts(ta) {
    if (!ta) return;
    ta.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      var k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); applyMd(ta, 'bold'); }
      else if (k === 'i') { e.preventDefault(); applyMd(ta, 'italic'); }
      else if (k === 'k') { e.preventDefault(); applyMd(ta, 'link'); }
      else if (k === '`') { e.preventDefault(); applyMd(ta, 'code'); }
    });
  }
  function bindMdToolbar() {
    var btns = document.querySelectorAll('.md-toolbar .md-btn');
    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ta = document.getElementById(btn.getAttribute('data-target'));
        var type = btn.getAttribute('data-md');
        if (type === 'color') {
          applyColor(ta, btn.getAttribute('data-color'));
        } else {
          applyMd(ta, type);
        }
      });
    });
  }

  /* ================= 查看笔记 ================= */
  function openViewModal() {
    $('viewDate').value = toDateStr(new Date());
    renderViewNote();
    $('viewModal').classList.remove('hidden');
  }
  function closeViewModal() {
    $('viewModal').classList.add('hidden');
  }
  function renderViewNote() {
    var d = parseDateStr($('viewDate').value);
    var e = entryAt(d);
    var label = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK[d.getDay()];
    var el = $('viewContent');
    if (e) {
      var title = label + (e.heading ? ' ' + e.heading : '');
      el.innerHTML = '<div class="view-title">' + escapeHtml(title) + '</div>' + renderMd(e.md);
    } else {
      el.innerHTML = '<div class="view-title">' + escapeHtml(label) + '</div>' +
        '<p class="missing">这一天没有复盘记录。</p>';
    }
  }
  function shiftViewDay(delta) {
    var d = parseDateStr($('viewDate').value);
    d.setDate(d.getDate() + delta);
    $('viewDate').value = toDateStr(d);
    renderViewNote();
  }
  function editFromView() {
    var d = parseDateStr($('viewDate').value);
    closeViewModal();
    openEditModal(d.getMonth() + 1, d.getDate());
  }

  /* ================= 图片查看器 ================= */
  var lb = { scale: 1, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0, list: [], index: -1 };
  var LB_MIN = 0.2, LB_MAX = 8;

  function openLightbox(list, index) {
    lb.list = list || [];
    lb.index = (index != null && index >= 0) ? index : 0;
    showLightboxImage();
    $('lightbox').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function showLightboxImage() {
    var src = lb.list[lb.index];
    if (!src) return;
    $('lightboxImg').src = src;
    lb.scale = 1; lb.tx = 0; lb.ty = 0;
    applyLightbox();
    updateLightboxNav();
  }
  function updateLightboxNav() {
    var multi = lb.list && lb.list.length > 1;
    $('lightboxPrev').style.display = multi ? '' : 'none';
    $('lightboxNext').style.display = multi ? '' : 'none';
    if (multi) {
      $('lightboxCounter').textContent = (lb.index + 1) + ' / ' + lb.list.length;
      $('lightboxCounter').style.display = '';
    } else {
      $('lightboxCounter').textContent = '';
      $('lightboxCounter').style.display = 'none';
    }
  }
  function lightboxStep(delta) {
    var ni = lb.index + delta;
    if (ni < 0 || ni >= lb.list.length) return;
    lb.index = ni;
    showLightboxImage();
  }
  function closeLightbox() {
    $('lightbox').classList.add('hidden');
    $('lightboxImg').src = '';
    lb.scale = 1; lb.tx = 0; lb.ty = 0;
    lb.list = []; lb.index = -1;
    document.body.style.overflow = '';
  }
  function applyLightbox() {
    $('lightboxImg').style.transform = 'translate(' + lb.tx + 'px, ' + lb.ty + 'px) scale(' + lb.scale + ')';
    $('lightboxScale').textContent = Math.round(lb.scale * 100) + '%';
  }
  function lightboxZoom(factor, mx, my) {
    var ns = lb.scale * factor;
    ns = Math.min(LB_MAX, Math.max(LB_MIN, ns));
    if (mx != null && my != null) {
      var r = $('lightboxImg').getBoundingClientRect();
      var px = mx - (r.left + r.width / 2);
      var py = my - (r.top + r.height / 2);
      var ratio = ns / lb.scale;
      lb.tx += px * (1 - ratio);
      lb.ty += py * (1 - ratio);
    }
    lb.scale = ns;
    applyLightbox();
  }

  function bindLightbox() {
    $('lightboxClose').addEventListener('click', closeLightbox);
    $('lightboxMask').addEventListener('click', closeLightbox);
    $('lightboxIn').addEventListener('click', function () { lightboxZoom(1.25); });
    $('lightboxOut').addEventListener('click', function () { lightboxZoom(0.8); });
    $('lightboxReset').addEventListener('click', function () {
      lb.scale = 1; lb.tx = 0; lb.ty = 0; applyLightbox();
    });

    // 上一张 / 下一张
    $('lightboxPrev').addEventListener('click', function (e) { e.stopPropagation(); lightboxStep(-1); });
    $('lightboxNext').addEventListener('click', function (e) { e.stopPropagation(); lightboxStep(1); });

    // 滚轮缩放（以鼠标位置为中心）
    $('lightbox').addEventListener('wheel', function (e) {
      e.preventDefault();
      lightboxZoom(e.deltaY < 0 ? 1.1 : 0.9, e.clientX, e.clientY);
    }, { passive: false });

    // 双击放大/还原
    $('lightboxImg').addEventListener('dblclick', function (e) {
      if (lb.scale > 1.01) {
        lb.scale = 1; lb.tx = 0; lb.ty = 0; applyLightbox();
      } else {
        lightboxZoom(2, e.clientX, e.clientY);
      }
    });

    // 任意大小都可拖拽查看（不再限制必须放大后）
    $('lightboxImg').addEventListener('mousedown', function (e) {
      lb.dragging = true; lb.sx = e.clientX; lb.sy = e.clientY; lb.ox = lb.tx; lb.oy = lb.ty;
      e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
      if (!lb.dragging) return;
      lb.tx = lb.ox + (e.clientX - lb.sx);
      lb.ty = lb.oy + (e.clientY - lb.sy);
      applyLightbox();
    });
    document.addEventListener('mouseup', function () { lb.dragging = false; });

    // 键盘：ESC 关闭，左右方向键切换图片
    document.addEventListener('keydown', function (e) {
      if ($('lightbox').classList.contains('hidden')) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') lightboxStep(-1);
      else if (e.key === 'ArrowRight') lightboxStep(1);
    });
  }

  /* ================= 事件绑定 ================= */
  function bindEvents() {
    $('datePicker').addEventListener('change', render);
    $('todayBtn').addEventListener('click', function () {
      $('datePicker').value = toDateStr(new Date());
      render();
    });
    // 前一天 / 后一天 快速切换
    $('prevDayBtn').addEventListener('click', function () {
      var d = parseDateStr($('datePicker').value);
      d.setDate(d.getDate() - 1);
      $('datePicker').value = toDateStr(d);
      render();
    });
    $('nextDayBtn').addEventListener('click', function () {
      var d = parseDateStr($('datePicker').value);
      d.setDate(d.getDate() + 1);
      $('datePicker').value = toDateStr(d);
      render();
    });

    $('settingsBtn').addEventListener('click', function () {
      $('settingsPanel').classList.toggle('hidden');
    });

    $('intervalInput').addEventListener('change', function () {
      store(LS_KEYS.intervals, $('intervalInput').value);
      render();
    });

    $('yearInput').addEventListener('change', function () {
      store(LS_KEYS.year, $('yearInput').value);
      if (currentMd) {
        entries = buildEntries(parseMarkdown(currentMd), getYear());
      }
      render();
    });

    var presetBtns = document.querySelectorAll('.chip[data-intervals]');
    presetBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        $('intervalInput').value = btn.getAttribute('data-intervals');
        store(LS_KEYS.intervals, $('intervalInput').value);
        render();
      });
    });

    $('uploadBtn').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function () {
      if (this.files && this.files[0]) onFile(this.files[0]);
      this.value = '';
    });

    $('pasteBtn').addEventListener('click', function () {
      $('pasteArea').classList.toggle('hidden');
    });
    $('pasteCancelBtn').addEventListener('click', function () {
      $('pasteArea').classList.add('hidden');
      $('pasteText').value = '';
    });
    $('pasteSaveBtn').addEventListener('click', function () {
      var text = $('pasteText').value;
      if (!text.trim()) { alert('请先粘贴内容'); return; }
      store(LS_KEYS.md, text);
      store(LS_KEYS.mdSource, '粘贴文本');
      applyData(text, '粘贴文本');
      $('pasteArea').classList.add('hidden');
      $('pasteText').value = '';
    });

    $('reloadBtn').addEventListener('click', function () {
      loadFromServer().then(function (ok) {
        if (!ok) {
          setDataStatus('未找到 ' + DATA_FILE + '（若通过双击打开，请改用「上传文件」或「粘贴文本」）', entries.length);
        }
      });
    });

    $('themeToggle').addEventListener('click', toggleTheme);

    // 目标倒计时
    $('countdownTitle').addEventListener('change', function () {
      localStorage.setItem(LS_KEYS.countdownTitle, this.value.trim() || '目标日');
      renderCountdown();
    });
    $('countdownDate').addEventListener('change', function () {
      localStorage.setItem(LS_KEYS.countdownDate, this.value);
      renderCountdown();
    });
    $('countdownCalcBtn').addEventListener('click', calcTargetFromDays);

    // 新增复盘
    $('addBtn').addEventListener('click', openAddModal);
    $('addDate').addEventListener('change', syncAddWithDate);
    $('addPrevBtn').addEventListener('click', function () {
      var d = parseDateStr($('addDate').value);
      d.setDate(d.getDate() - 1);
      $('addDate').value = toDateStr(d);
      syncAddWithDate();
    });
    $('addNextBtn').addEventListener('click', function () {
      var d = parseDateStr($('addDate').value);
      d.setDate(d.getDate() + 1);
      $('addDate').value = toDateStr(d);
      syncAddWithDate();
    });
    $('addCloseBtn').addEventListener('click', closeAddModal);
    $('addCancelBtn').addEventListener('click', closeAddModal);
    $('addSaveBtn').addEventListener('click', doSave);
    $('addModal').addEventListener('click', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) closeAddModal();
    });

    // 编辑复盘
    $('editCloseBtn').addEventListener('click', closeEditModal);
    $('editCancelBtn').addEventListener('click', closeEditModal);
    $('editSaveBtn').addEventListener('click', doEditSave);
    $('editModal').addEventListener('click', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) closeEditModal();
    });

    // Markdown 编辑辅助（工具栏按钮 + 快捷键）
    bindMdToolbar();
    bindMdShortcuts($('editText'));
    bindMdShortcuts($('addText'));

    // 查看笔记
    $('viewBtn').addEventListener('click', openViewModal);
    $('viewCloseBtn').addEventListener('click', closeViewModal);
    $('viewEditBtn').addEventListener('click', editFromView);
    $('viewDate').addEventListener('change', renderViewNote);
    $('viewPrevBtn').addEventListener('click', function () { shiftViewDay(-1); });
    $('viewNextBtn').addEventListener('click', function () { shiftViewDay(1); });
    $('viewModal').addEventListener('click', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) closeViewModal();
    });

    // 图片点击打开查看器（放大/缩放/拖拽，仿微信；同一笔记内可上下切换）
    document.addEventListener('click', function (e) {
      if (e.target && e.target.tagName === 'IMG' && e.target.getAttribute('src')) {
        if (!$('lightbox').contains(e.target)) {
          // 收集同一笔记内容容器（.markdown）里的所有图片，便于左右切换
          var container = e.target.closest('.markdown');
          var list = [];
          var idx = -1;
          if (container) {
            var imgs = container.querySelectorAll('img');
            for (var i = 0; i < imgs.length; i++) {
              var s = imgs[i].getAttribute('src');
              if (s) {
                if (imgs[i] === e.target) idx = list.length;
                list.push(s);
              }
            }
          }
          if (idx < 0) { list = [e.target.getAttribute('src')]; idx = 0; }
          openLightbox(list, idx);
        }
      }
    });

    // 图片查看器事件
    bindLightbox();

    // 侧边悬浮新增笔记按钮：等同顶部「＋ 新增复盘」
    $('floatingAddBtn').addEventListener('click', openAddModal);
    // 侧边悬浮编辑按钮：点它编辑「当前正在看的这一天」
    $('floatingEditBtn').addEventListener('click', function () {
      var c = pendingCards[currentCardIndex];
      if (c) openEditModal(c.month, c.day);
    });
    // 回到顶部按钮
    $('backTopBtn').addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    // 跟随滚动实时判断当前阅读的是哪张卡片（节流），并同步更新回到顶部按钮
    var scrollTick = false;
    window.addEventListener('scroll', function () {
      if (scrollTick) return;
      scrollTick = true;
      requestAnimationFrame(function () {
        scrollTick = false;
        updateFloatingEdit();
        updateBackTop();
      });
    }, { passive: true });

    // 每日鼓励弹窗关闭
    $('greetCloseBtn').addEventListener('click', closeGreet);
    $('greetModal').addEventListener('click', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) closeGreet();
    });
    // 每日鼓励语核心句（自定义）
    $('greetTextInput').addEventListener('change', function () {
      var v = this.value.trim();
      localStorage.setItem(LS_KEYS.greetText, v || GREET_CORE_DEFAULT);
    });
  }

  /* ================= 初始化 ================= */
  function init() {
    applyTheme(localStorage.getItem(LS_KEYS.theme) || 'light');

    // 设置
    $('intervalInput').value = localStorage.getItem(LS_KEYS.intervals) || DEFAULT_INTERVALS;
    $('yearInput').value = localStorage.getItem(LS_KEYS.year) || String(new Date().getFullYear());
    $('datePicker').value = toDateStr(new Date());

    // 倒计时
    $('countdownTitle').value = getCountdownTitle();
    $('countdownDate').value = localStorage.getItem(LS_KEYS.countdownDate) || '';
    renderCountdown();

    // 每日鼓励语核心句
    $('greetTextInput').value = getGreetCore();

    bindEvents();
    updateBackTop();

    // 每日鼓励弹窗（每天第一次打开才弹）
    checkGreet();

    // 文件共享入口：本地开启(ENABLE_SHARE=1)时显示，服务器自动隐藏
    fetch('/api/health').then(function (r) { return r.json(); }).then(function (d) {
      var entry = $('shareEntry');
      if (entry && d && d.share) entry.classList.remove('hidden');
    }).catch(function () {});

    // 数据：优先读原始文件（经 /api/data）；读不到再用本地缓存
    loadFromServer().then(function (ok) {
      if (!ok && !loadFromCache()) {
        entries = [];
        setDataStatus('未加载数据（请通过 http 服务器打开，或「上传文件」/「粘贴文本」）', 0);
        render();
      }
    });

    // 每 30 秒自动检测原始文件是否更新，有变化则自动同步（无需手动刷新）
    setInterval(function () { loadFromServer(); }, 30000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
