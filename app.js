/* sppt 记账 —— 本地优先 + 云端合并，可装到桌面 */
(function () {
  'use strict';

  /* 云端配置来自 config.js（不进仓库），缺失时自动降级为纯本地 */
  var APP_CONF = window.APP_CONFIG || {};
  var CLOUD_CONFIG = APP_CONF.cloud || {};
  var BOOK_ID = 'sppt-main';
  /* 旧版本用过 'sppt' 这个账本编号。留着自动合并，防止旧缓存里的记录丢掉。 */
  var LEGACY_BOOK = 'sppt';
  /* 早期界面测试留下的假数据 + 已确认作废的两笔，永远不并入真实账本 */
  var JUNK_IDS = ['a1', 'a2', 'a3', 'a4', 'a5', 'verify-temp-1',
    '1796485193081a97b', '17964852115109520'];

  var LS_KEY = 'prepay.v1';
  var LS_BAK = 'prepay.v1.bak';
  var BAR_KEY = 'prepay.barClosedAt';
  var METHODS = ['发红包', '打银行卡', '微信转账', '支付宝', '现金'];

  var UA = navigator.userAgent || '';
  var IS_WECHAT = /MicroMessenger/i.test(UA);
  var IS_IOS = /iPhone|iPad|iPod/i.test(UA);

  var db = loadData();

  /* 一次性清理：早期做界面测试时留下的演示数据，避免混进真实账本 */
  (function purgeTestData() {
    var before = db.records.length;
    db.records = db.records.filter(function (r) { return JUNK_IDS.indexOf(r.id) === -1; });
    if (db.records.length !== before) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(db)); } catch (e) { }
    }
  })();

  var today = new Date();
  var viewYM = ymd(today).slice(0, 7);
  var viewY = today.getFullYear();
  var draft = { amount: '', method: db.lastMethod || METHODS[0], date: ymd(today), note: '' };
  var toastTimer = null;
  var detailId = null;
  var deferredPrompt = null;
  var cloud = null;
  var cloudState = 'idle';   // idle | local | syncing | ok | offline

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function ymd(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function money(n) {
    var v = Math.abs(n) < 0.005 ? 0 : n;
    return '¥' + v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 数据存取 ---------------- */
  function readKey(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && Array.isArray(o.records)) {
        return { records: o.records, lastMethod: o.lastMethod || METHODS[0] };
      }
    } catch (e) { /* 数据损坏，交给备份 */ }
    return null;
  }

  function loadData() {
    var main = readKey(LS_KEY);
    if (main) return main;
    var bak = readKey(LS_BAK);
    if (bak) return bak;
    return { records: [], lastMethod: METHODS[0] };
  }

  function saveData() {
    try {
      var prev = localStorage.getItem(LS_KEY);
      if (prev) localStorage.setItem(LS_BAK, prev);
      localStorage.setItem(LS_KEY, JSON.stringify(db));
    } catch (e) {
      toast('保存失败：手机存储空间可能满了');
    }
  }

  function liveRecords() {
    return db.records.filter(function (r) { return !r.deleted; });
  }

  function recordsOfMonth(ym) {
    return liveRecords().filter(function (r) { return r.date.slice(0, 7) === ym; })
      .sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return a.id < b.id ? 1 : -1;
      });
  }

  function sumOf(list) {
    return list.reduce(function (s, r) { return s + Number(r.amount); }, 0);
  }

  function shiftMonth(ym, delta) {
    var p = ym.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1 + delta, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function dateLabel(iso) {
    var t = ymd(new Date());
    if (iso === t) return '今天';
    var y = new Date(); y.setDate(y.getDate() - 1);
    if (iso === ymd(y)) return '昨天';
    var b = new Date(); b.setDate(b.getDate() - 2);
    if (iso === ymd(b)) return '前天';
    var p = iso.split('-');
    return Number(p[1]) + '月' + Number(p[2]) + '日';
  }

  /* 列表里显示的完整日期：今年省掉年份，往年带上年份 */
  function fullDateLabel(iso) {
    var p = iso.split('-');
    var y = Number(p[0]);
    var txt = Number(p[1]) + '月' + Number(p[2]) + '日';
    return y === new Date().getFullYear() ? txt : y + '年' + txt;
  }

  /* 详情页用：一律带上年份 */
  function ymdLabel(iso) {
    var p = iso.split('-');
    return Number(p[0]) + '年' + Number(p[1]) + '月' + Number(p[2]) + '日';
  }

  /* 记账时间（这笔是什么时候录进 App 的） */
  function tsText(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function recordedLabel(ts) {
    var t = tsText(ts);
    if (!t) return '';
    var p = t.split(' ');
    var q = p[0].split('-');
    return Number(q[0]) + '年' + Number(q[1]) + '月' + Number(q[2]) + '日 ' + p[1];
  }

  function newId() {
    return String(Date.now()) + '-' + Math.random().toString(16).slice(2, 8);
  }

  /* ---------------- 云端同步 ---------------- */
  function initCloud() {
    if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) return null;
    if (!CLOUD_CONFIG.endpoint || !CLOUD_CONFIG.publishableKey) return null;
    try {
      cloud = window.WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: CLOUD_CONFIG.endpoint,
        oauthRelayBaseUrl: CLOUD_CONFIG.oauthRelayBaseUrl,
        publishableKey: CLOUD_CONFIG.publishableKey
      });
    } catch (e) {
      cloud = null;
    }
    return cloud;
  }

  function whenCloudReady(cb) {
    var tries = 0;
    (function check() {
      if (window.WorkBuddyCloud && window.WorkBuddyCloud.createWorkBuddyCloud) {
        cb(initCloud());
        return;
      }
      if (tries++ >= 40) { cb(null); return; }
      setTimeout(check, 100);
    })();
  }

  function pushAll() {
    if (!cloud) return Promise.resolve();
    var live = db.records.filter(function (r) { return !r.deleted; });
    var deadIds = db.records.filter(function (r) { return r.deleted; })
      .map(function (r) { return r.id; });
    var tasks = [];

    /* 新增：只插入云端没有的，不覆盖已有（避免把云端已删的又复活） */
    if (live.length) {
      tasks.push(
        cloud.database.from('prepay_records')
          .upsert(live.map(function (r) {
            return {
              book_id: BOOK_ID,
              rec_uid: r.id,
              rec_date: r.date,
              amount: Number(r.amount),
              method: r.method,
              note: r.note || '',
              recorded_at: r.ts || null,
              deleted: false
            };
          }), { onConflict: 'book_id,rec_uid', ignoreDuplicates: true })
          .then(function (res) { if (res && res.error) throw res.error; })
      );
    }

    /* 删除：把云端对应记录标记为已删除，一次请求批量处理 */
    if (deadIds.length) {
      tasks.push(
        cloud.database.from('prepay_records')
          .update({ deleted: true })
          .eq('book_id', BOOK_ID)
          .in('rec_uid', deadIds)
          .then(function (res) { if (res && res.error) throw res.error; })
      );
    }

    if (!tasks.length) return Promise.resolve();
    return Promise.all(tasks);
  }

  function syncPull() {
    if (!cloud) return Promise.resolve([]);
    return cloud.database.from('prepay_records')
      .select('rec_uid,rec_date,amount,method,note,recorded_at,deleted')
      .eq('book_id', BOOK_ID)
      .limit(2000)
      .then(function (res) {
        if (res && res.error) throw res.error;
        return res.data || [];
      });
  }

  function mergeCloudRows(rows) {
    var byId = {};
    db.records.forEach(function (r) { byId[r.id] = r; });
    var changed = 0;
    rows.forEach(function (c) {
      if (!c || !c.rec_uid) return;
      if (JUNK_IDS.indexOf(c.rec_uid) !== -1) return;
      var local = byId[c.rec_uid];
      if (!local) {
        var rec = {
          id: c.rec_uid,
          date: c.rec_date,
          amount: Number(c.amount),
          method: c.method || METHODS[0],
          note: c.note || ''
        };
        if (c.recorded_at) rec.ts = c.recorded_at;
        if (c.deleted) rec.deleted = true;
        db.records.push(rec);
        changed++;
      } else if (c.deleted && !local.deleted) {
        local.deleted = true;
        changed++;
      } else if (c.recorded_at && !local.ts) {
        local.ts = c.recorded_at;
        changed++;
      }
    });
    return changed;
  }

  function syncPush() {
    if (!cloud) return;
    cloudState = 'syncing';
    renderDataStat();
    pushAll().then(function () {
      cloudState = 'ok';
      renderDataStat();
    }).catch(function () {
      cloudState = 'offline';
      renderDataStat();
    });
  }

  /* 把旧账本里还没搬过来的真实记录并进来（旧版本页面写的账，不能丢） */
  function syncLegacy() {
    if (!cloud) return Promise.resolve(0);
    return cloud.database.from('prepay_records')
      .select('rec_uid,rec_date,amount,method,note,recorded_at,deleted')
      .eq('book_id', LEGACY_BOOK)
      .limit(2000)
      .then(function (res) {
        if (res && res.error) throw res.error;
        var rows = (res.data || []).filter(function (r) {
          return r && r.rec_uid && !r.deleted && JUNK_IDS.indexOf(r.rec_uid) === -1;
        });
        return mergeCloudRows(rows);
      })
      .catch(function () { return 0; });
  }

  function syncNow() {
    if (!cloud) { cloudState = 'local'; renderDataStat(); return; }
    cloudState = 'syncing';
    renderDataStat();
    syncPull().then(function (rows) {
      var changed = mergeCloudRows(rows);
      return syncLegacy().then(function (n) { return changed + n; });
    }).then(function (changed) {
      if (changed) { saveData(); renderAll(); }
      return pushAll();
    }).then(function () {
      cloudState = 'ok';
      renderDataStat();
    }).catch(function () {
      cloudState = 'offline';
      renderDataStat();
    });
  }

  /* ---------------- 渲染：本月 ---------------- */
  function renderMonth() {
    var p = viewYM.split('-');
    $('monthLabel').textContent = p[0] + '年' + Number(p[1]) + '月';
    $('monthTotalLabel').textContent = viewYM === ymd(new Date()).slice(0, 7)
      ? '本月已预支' : Number(p[1]) + '月已预支';

    var list = recordsOfMonth(viewYM);
    var total = sumOf(list);

    $('monthTotal').textContent = money(total);
    $('monthCount').textContent = '共 ' + list.length + ' 笔';

    $('monthList').innerHTML = list.map(function (r) {
      var p = r.date.split('-');
      return '<li class="rec" data-id="' + esc(r.id) + '">' +
        '<div class="rec-day">' +
          '<span class="rd-m">' + Number(p[1]) + '月</span>' +
          '<span class="rd-d">' + Number(p[2]) + '日</span>' +
        '</div>' +
        '<div class="rec-main">' +
          '<div class="rec-method">' + esc(r.method) + '</div>' +
          (r.note ? '<div class="rec-note">' + esc(r.note) + '</div>' : '') +
        '</div>' +
        '<div class="rec-amt">' + money(Number(r.amount)) + '</div>' +
      '</li>';
    }).join('');

    $('monthList').classList.toggle('hidden', list.length === 0);
    $('monthEmpty').classList.toggle('hidden', list.length > 0);

    /* 本月为空但别的月份有账时，提示总账，避免误以为记录丢了 */
    var all = liveRecords();
    if (!list.length && all.length) {
      $('emptySub').textContent = '全部 ' + all.length + ' 笔，共 ' + money(sumOf(all)) + '，点右下「全年」查看';
    } else {
      $('emptySub').textContent = '点下面的「记一笔」，记第一笔';
    }
  }

  /* ---------------- 渲染：全年 ---------------- */
  function renderYear() {
    $('yearLabel').textContent = viewY + ' 年';

    var yearRecs = liveRecords().filter(function (r) { return r.date.slice(0, 4) === String(viewY); });
    var total = sumOf(yearRecs);

    $('yearTotal').textContent = money(total);
    $('yearSub').textContent = '共 ' + yearRecs.length + ' 笔';

    var avgEl = $('yearAvg');
    if (avgEl) {
      if (yearRecs.length) {
        var byMonth = {};
        yearRecs.forEach(function (r) {
          var k = Number(r.date.slice(5, 7));
          byMonth[k] = (byMonth[k] || 0) + Number(r.amount);
        });
        var topM = 0, topV = -1;
        Object.keys(byMonth).forEach(function (k) {
          if (byMonth[k] > topV) { topV = byMonth[k]; topM = Number(k); }
        });
        avgEl.textContent = '平均每笔 ' + money(total / yearRecs.length) +
          (topM ? ' · 最多的月份是 ' + topM + ' 月' : '');
      } else {
        avgEl.textContent = '';
      }
    }

    var html = '';
    for (var m = 1; m <= 12; m++) {
      var ym = viewY + '-' + pad2(m);
      var list = recordsOfMonth(ym);
      var t = sumOf(list);
      html += '<li class="year-row' + (t === 0 ? ' zero' : '') + '" data-ym="' + ym + '">' +
        '<span class="year-m">' + m + ' 月</span>' +
        '<span class="year-amt">' + money(t) + '</span>' +
        '<span class="year-n">' + (list.length ? list.length + ' 笔' : '没记') + '</span>' +
      '</li>';
    }
    $('yearList').innerHTML = html;

    renderDataStat();
  }

  var SYNC_TEXT = {
    idle: '',
    local: '只存在这台手机上',
    syncing: '正在保存…',
    ok: '已保存到云端 · 换手机不丢',
    offline: '暂时没联网，已存在手机上'
  };

  function renderDataStat() {
    var n = liveRecords().length;
    var latest = liveRecords().slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    var parts = [];
    parts.push(n ? '共 ' + n + ' 条记录' : '还没有记录');
    if (latest) parts.push('最近一笔 ' + latest.date);
    if (SYNC_TEXT[cloudState]) parts.push(SYNC_TEXT[cloudState]);
    $('dataStat').textContent = parts.join(' · ');
  }

  function renderAll() {
    renderMonth();
    renderYear();
  }

  /* ---------------- 视图切换 ---------------- */
  function showView(name) {
    $('viewMonth').classList.toggle('hidden', name !== 'month');
    $('viewYear').classList.toggle('hidden', name !== 'year');
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.dataset.view === name);
    });
    window.scrollTo(0, 0);
  }

  /* ---------------- 记一笔 ---------------- */
  function renderMethods() {
    $('methods').innerHTML = METHODS.map(function (m) {
      return '<button class="method' + (m === draft.method ? ' on' : '') + '" data-m="' + m + '">' + m + '</button>';
    }).join('');
  }

  function renderAmount() {
    $('amountText').textContent = draft.amount || '0';
  }

  function openEntry() {
    draft.amount = '';
    draft.date = ymd(new Date());
    draft.note = '';
    draft.method = db.lastMethod || METHODS[0];
    renderMethods();
    renderAmount();
    updateDateBtn();
    $('noteInput').value = '';
    $('noteInput').classList.add('hidden');
    $('entry').classList.remove('hidden');
  }

  function closeEntry() { $('entry').classList.add('hidden'); }

  function updateDateBtn() {
    var t = $('dateChipText');
    if (t) t.textContent = dateLabel(draft.date);
  }

  function pressKey(k) {
    if (k === 'del') {
      draft.amount = draft.amount.slice(0, -1);
    } else if (k === '.') {
      if (draft.amount.indexOf('.') === -1) draft.amount = (draft.amount || '0') + '.';
    } else {
      if (draft.amount.replace('.', '').length >= 8) return;
      if (draft.amount === '0') draft.amount = k;
      else draft.amount += k;
      if (draft.amount.indexOf('.') !== -1 && draft.amount.split('.')[1].length > 2) {
        draft.amount = draft.amount.slice(0, -1);
      }
    }
    renderAmount();
    if (navigator.vibrate) navigator.vibrate(8);
  }

  function saveRecord() {
    var amt = Number(draft.amount);
    if (!amt || amt <= 0) {
      var b = $('saveBtn');
      b.classList.add('shake');
      setTimeout(function () { b.classList.remove('shake'); }, 320);
      toast('请先输入金额');
      return;
    }
    var rec = {
      id: newId(),
      date: draft.date,
      amount: Math.round(amt * 100) / 100,
      method: draft.method,
      note: draft.note.trim(),
      ts: new Date().toISOString()
    };
    db.records.push(rec);
    db.lastMethod = draft.method;
    saveData();

    viewYM = rec.date.slice(0, 7);
    viewY = Number(rec.date.slice(0, 4));
    closeEntry();
    showView('month');
    renderAll();
    syncPush();

    toast('已记下 ' + money(rec.amount), '撤销', function () {
      var target = db.records.filter(function (r) { return r.id === rec.id; })[0];
      if (target) target.deleted = true;
      saveData();
      renderAll();
      syncPush();
      toast('已撤销');
    });
  }

  /* ---------------- 记录详情 ---------------- */
  function openDetail(id) {
    var rec = db.records.filter(function (r) { return r.id === id; })[0];
    if (!rec) return;
    detailId = id;
    $('detailAmount').textContent = money(Number(rec.amount));
    $('detailRows').innerHTML =
      '<div><span>预支日期</span><span>' + ymdLabel(rec.date) + '</span></div>' +
      '<div><span>方式</span><span>' + esc(rec.method) + '</span></div>' +
      (rec.note ? '<div><span>备注</span><span>' + esc(rec.note) + '</span></div>' : '') +
      (recordedLabel(rec.ts) ? '<div><span>记账时间</span><span>' + recordedLabel(rec.ts) + '</span></div>' : '');
    $('detail').classList.remove('hidden');
  }

  function deleteRecord() {
    if (!detailId) return;
    if (!confirm('确定删除这笔记录吗？删除后不能恢复。')) return;
    var target = db.records.filter(function (r) { return r.id === detailId; })[0];
    if (target) target.deleted = true;
    saveData();
    $('detail').classList.add('hidden');
    detailId = null;
    renderAll();
    syncPush();
    toast('已删除');
  }

  /* ---------------- 粘贴一句话记账 ---------------- */
  var smartItems = [];

  var STOP_WORDS = /(预支|支取|支了|支出|借了|借|拿了|拿|取了|取|给了|给|转了|转|付了|付|发的|发了|发|用|从|到|是|的|了|块钱|块|元|钱|整|左右|大概|一共|共|今天|昨天|前天|早上|中午|晚上|上午|下午|已经|再|还)/g;

  function parseLine(line) {
    var raw = String(line || '').trim();
    if (!raw || raw.length < 2) return null;

    var rest = raw;
    var date = null;

    /* 日期：2026年12月1日 / 2026-12-01 / 12月1号 / 今天 / 昨天 / 前天 */
    var m = rest.match(/(\d{4})\s*[年\-\/\.]\s*(\d{1,2})\s*[月\-\/\.]\s*(\d{1,2})\s*[日号]?/);
    if (m) {
      date = m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
      rest = rest.replace(m[0], ' ');
    } else {
      m = rest.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
      if (m) {
        date = new Date().getFullYear() + '-' + pad2(m[1]) + '-' + pad2(m[2]);
        rest = rest.replace(m[0], ' ');
      } else if (/今天/.test(rest)) {
        date = ymd(new Date());
        rest = rest.replace(/今天/, ' ');
      } else if (/昨天|昨晚/.test(rest)) {
        var d1 = new Date(); d1.setDate(d1.getDate() - 1);
        date = ymd(d1);
        rest = rest.replace(/昨天|昨晚/, ' ');
      } else if (/前天/.test(rest)) {
        var d2 = new Date(); d2.setDate(d2.getDate() - 2);
        date = ymd(d2);
        rest = rest.replace(/前天/, ' ');
      }
    }

    /* 金额：优先带「块 / 元」，其次跟在动词后，最后取剩下的第一个数字 */
    var amount = null;
    var am = rest.match(/(\d[\d,]*(?:\.\d{1,2})?)\s*(?:块钱|块|元|圆)/);
    if (!am) am = rest.match(/(?:预支|支取|支了|支出|借了|借|拿了|拿|取了|取|给了|给|转了|转|付了|付)\s*(\d[\d,]*(?:\.\d{1,2})?)/);
    if (!am) am = rest.match(/(\d[\d,]*(?:\.\d{1,2})?)/);
    if (am) {
      amount = Number(am[1].replace(/,/g, ''));
      rest = rest.replace(am[0], ' ');
    }
    if (!amount || !isFinite(amount) || amount <= 0) return null;

    /* 支付方式 */
    var method = null;
    if (/红包/.test(raw)) method = '发红包';
    else if (/支付宝/.test(raw)) method = '支付宝';
    else if (/微信/.test(raw)) method = '微信转账';
    else if (/银行卡|打卡|卡上|卡里|卡付|银行|转账到卡/.test(raw)) method = '打银行卡';
    else if (/现金/.test(raw)) method = '现金';

    /* 备注：去掉日期、金额、方式词和口头语后剩下的内容 */
    var note = rest
      .replace(/发红包|红包|支付宝|微信转账|微信|银行卡|打卡|卡上|卡里|卡付|银行|转账|现金/g, ' ')
      .replace(STOP_WORDS, ' ')
      .replace(/[，,。.、；;：:！!？?（）()\[\]【】]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (note.length > 20) note = note.slice(0, 20);

    return {
      date: date,
      amount: Math.round(amount * 100) / 100,
      method: method,
      note: note,
      raw: raw
    };
  }

  function renderSmartPreview() {
    var text = $('smartText').value;
    var items = [];
    text.split(/\n+/).forEach(function (l) {
      var p = parseLine(l);
      if (p) items.push(p);
    });
    smartItems = items;

    var box = $('smartPreview');
    if (!items.length) {
      box.innerHTML = text.trim()
        ? '<div class="smart-empty">没认出记录。要有金额，比如「12月1号 1000 银行卡」</div>'
        : '';
      return;
    }

    var total = items.reduce(function (s, it) { return s + it.amount; }, 0);
    var html = items.map(function (it) {
      var d = it.date
        ? (Number(it.date.slice(5, 7)) + '月' + Number(it.date.slice(8, 10)) + '日')
        : '今天';
      var m = it.method || (db.lastMethod || METHODS[0]);
      return '<div class="smart-item">' +
        '<span class="si-date">' + d + '</span>' +
        '<span class="si-amt">' + money(it.amount) + '</span>' +
        '<span class="si-method">' + esc(m) + '</span>' +
      '</div>';
    }).join('');

    box.innerHTML = html + '<div class="smart-sum">识别出 ' + items.length + ' 笔，合计 ' + money(total) + '</div>';
  }

  function openSmart() {
    $('smartSheet').classList.remove('hidden');
    $('smartText').value = '';
    $('smartPreview').innerHTML = '';
    smartItems = [];

    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) {
        if (t && t.trim() && !$('smartText').value) {
          $('smartText').value = t.trim();
          renderSmartPreview();
        }
      }).catch(function () { /* 微信里可能读不到，手动粘贴 */ });
    }
    setTimeout(function () { $('smartText').focus(); }, 150);
  }

  function saveSmart() {
    if (!smartItems.length) { toast('还没认出记录'); return; }

    var seen = {};
    liveRecords().forEach(function (r) { seen[fingerprint(r)] = 1; });

    var added = 0;
    var lastMethod = null;
    smartItems.forEach(function (it) {
      var method = it.method || db.lastMethod || METHODS[0];
      var rec = {
        id: newId(),
        date: it.date || ymd(new Date()),
        amount: it.amount,
        method: method,
        note: it.note || '',
        ts: new Date().toISOString()
      };
      var fp = fingerprint(rec);
      if (seen[fp]) return;
      seen[fp] = 1;
      db.records.push(rec);
      added++;
      lastMethod = method;
    });

    if (!added) { toast('这些记录本来就有，没有重复添加'); return; }

    if (lastMethod) db.lastMethod = lastMethod;
    saveData();

    var latest = liveRecords().slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    if (latest) {
      viewYM = latest.date.slice(0, 7);
      viewY = Number(latest.date.slice(0, 4));
    }

    $('smartSheet').classList.add('hidden');
    $('smartText').value = '';
    $('smartPreview').innerHTML = '';
    smartItems = [];
    showView('month');
    renderAll();
    syncPush();
    toast('已记下 ' + added + ' 笔');
  }

  /* ---------------- 备份码 ---------------- */
  function b64enc(str) {
    var bytes = encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, function (_, h) {
      return String.fromCharCode(parseInt(h, 16));
    });
    return btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64dec(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var raw = atob(s);
    return decodeURIComponent(raw.split('').map(function (c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
  }

  function fingerprint(r) {
    return r.date + '|' + Number(r.amount).toFixed(2) + '|' + r.method + '|' + (r.note || '');
  }

  function encodeBackup() {
    var arr = liveRecords().slice()
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .map(function (r) {
        var idx = METHODS.indexOf(r.method);
        return [r.date, Number(r.amount), idx >= 0 ? idx : r.method, r.note || '', r.ts || ''];
      });
    return 'ZB1.' + b64enc(JSON.stringify(arr));
  }

  function decodeBackup(text) {
    var s = String(text || '').replace(/\s+/g, '');
    var m = s.match(/ZB1\.([A-Za-z0-9\-_]+)/);
    if (!m) return null;
    var arr;
    try { arr = JSON.parse(b64dec(m[1])); } catch (e) { return null; }
    if (!Array.isArray(arr)) return null;
    return arr.filter(function (a) {
      return Array.isArray(a) && /^\d{4}-\d{2}-\d{2}$/.test(a[0]) && Number(a[1]) > 0;
    }).map(function (a) {
      var method = typeof a[2] === 'number' ? (METHODS[a[2]] || METHODS[0]) : String(a[2] || METHODS[0]);
      return {
        date: a[0],
        amount: Math.round(Number(a[1]) * 100) / 100,
        method: method,
        note: String(a[3] || ''),
        ts: a[4] ? String(a[4]) : ''
      };
    });
  }

  function mergeRecords(list) {
    var seen = {};
    liveRecords().forEach(function (r) { seen[fingerprint(r)] = 1; });
    var added = 0;
    list.forEach(function (r) {
      var fp = fingerprint(r);
      if (seen[fp]) return;
      seen[fp] = 1;
      db.records.push({ id: newId(), date: r.date, amount: r.amount, method: r.method, note: r.note, ts: r.ts || '' });
      added++;
    });
    return added;
  }

  function openBackup() {
    if (!liveRecords().length) { toast('还没有记录，先记一笔吧'); return; }
    $('backupText').value = encodeBackup();
    $('backupSheet').classList.remove('hidden');
  }

  function copyBackup() {
    copyToClipboard($('backupText').value, '备份码已复制，去微信粘贴给自己');
  }

  function doRestore() {
    var list = decodeBackup($('restoreText').value);
    if (!list) { toast('这段文字不对，请重新复制完整的备份码'); return; }
    if (!list.length) { toast('备份码里没有记录'); return; }

    var added = mergeRecords(list);
    saveData();

    var latest = liveRecords().slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    if (latest) {
      viewYM = latest.date.slice(0, 7);
      viewY = Number(latest.date.slice(0, 4));
    }
    $('restoreSheet').classList.add('hidden');
    $('restoreText').value = '';
    showView('month');
    renderAll();
    syncPush();
    toast(added ? '已合并 ' + added + ' 条记录' : '这些记录本来就有，没有重复添加');
  }

  /* ---------------- 导出 ---------------- */
  function csvText() {
    var rows = [['月份', '预支日期', '金额', '方式', '备注', '记账时间']];
    liveRecords().slice()
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; })
      .forEach(function (r) {
        rows.push([r.date.slice(0, 7), r.date, Number(r.amount).toFixed(2), r.method, r.note || '', tsText(r.ts)]);
      });
    var total = sumOf(liveRecords());
    rows.push(['合计', '', total.toFixed(2), '', '', '']);

    return rows.map(function (cols) {
      return cols.map(function (c) {
        return '"' + String(c).replace(/"/g, '""') + '"';
      }).join(',');
    }).join('\r\n');
  }

  function exportCsv() {
    if (!liveRecords().length) { toast('还没有记录，先记一笔吧'); return; }
    var text = '\ufeff' + csvText();
    var fileName = '工资预支记录_' + viewY + '年.csv';
    /* 安卓安装包里没有浏览器下载器，走原生保存到「下载」文件夹 */
    if (window.AndroidBridge && window.AndroidBridge.saveText) {
      try {
        if (window.AndroidBridge.saveText(fileName, text)) return;
      } catch (e) { /* 落到下面的浏览器下载 */ }
    }
    var blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('已导出，去「文件/下载」里找');
  }

  function copyToClipboard(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(okMsg);
      }, fallbackCopy);
    } else {
      fallbackCopy();
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try { document.execCommand('copy'); toast(okMsg); }
      catch (e) { toast('复制失败，请长按文字手动复制'); }
      document.body.removeChild(ta);
    }
  }

  function copyText() {
    if (!liveRecords().length) { toast('还没有记录'); return; }
    copyToClipboard(csvText().replace(/\r\n/g, '\n'), '已复制，可以粘贴到微信里');
  }

  /* ---------------- 装到桌面 ---------------- */
  function isStandalone() {
    if (window.AndroidBridge && window.AndroidBridge.platform) return true;
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function barClosedRecently() {
    try {
      var t = Number(localStorage.getItem(BAR_KEY) || 0);
      return !!t && (Date.now() - t) < 7 * 864e5;
    } catch (e) { return false; }
  }

  function showInstallBar(text, btnText) {
    $('installText').textContent = text;
    $('installAction').textContent = btnText;
    $('installBar').classList.remove('hidden');
  }

  function hideInstallBar() { $('installBar').classList.add('hidden'); }

  function installHelpHtml() {
    var steps;
    if (IS_WECHAT) {
      steps = ['点右上角「···」', '选「在浏览器打开」', '在浏览器里点菜单「添加到主屏幕」'];
    } else if (IS_IOS) {
      steps = ['用 Safari 打开这个页面', '点底部中间的「分享」按钮', '往下找到「添加到主屏幕」，点「添加」'];
    } else {
      steps = ['用手机浏览器打开这个页面', '点右上角「⋮」菜单', '选「添加到主屏幕」或「安装应用」'];
    }
    return '<ol class="help-list">' + steps.map(function (s) {
      return '<li>' + esc(s) + '</li>';
    }).join('') + '</ol>' +
    '<p class="help-tip">装好后，手机桌面上会出现一个图标，以后只点它记账。</p>';
  }

  function openInstallHelp() {
    $('installHelpBody').innerHTML = installHelpHtml();
    $('installHelp').classList.remove('hidden');
  }

  function doInstall() {
    if (IS_WECHAT) { openInstallHelp(); return; }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function (res) {
        if (res && res.outcome === 'accepted') hideInstallBar();
        deferredPrompt = null;
      }, function () { deferredPrompt = null; });
      return;
    }
    openInstallHelp();
  }

  function initInstallBar() {
    if (isStandalone()) {
      hideInstallBar();
      $('installBtn2').classList.add('hidden');
      return;
    }
    $('installBtn2').classList.remove('hidden');

    if (barClosedRecently()) return;

    if (IS_WECHAT) {
      showInstallBar('微信里打开的是临时页面。点右上角「···」→「在浏览器打开」，再添加到桌面。', '看怎么装');
    } else if (deferredPrompt) {
      showInstallBar('装到桌面，以后点图标就能记账，跟 App 一样。', '装到桌面');
    } else {
      showInstallBar('装到桌面，以后点图标就能记账，跟 App 一样。', '看怎么装');
    }
  }

  /* ---------------- 提示条 ---------------- */
  function toast(msg, actionText, action) {
    var t = $('toast');
    t.innerHTML = '';
    var span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    if (actionText) {
      var btn = document.createElement('button');
      btn.textContent = actionText;
      btn.onclick = function () { hideToast(); action && action(); };
      t.appendChild(btn);
    }
    t.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, actionText ? 5000 : 2400);
  }

  function hideToast() {
    $('toast').classList.add('hidden');
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  }

  /* ---------------- 事件绑定 ---------------- */
  $('addBtn').onclick = openEntry;
  $('closeEntry').onclick = closeEntry;

  $('pad').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b && b.dataset.k) pressKey(b.dataset.k);
  });

  $('methods').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    draft.method = b.dataset.m;
    renderMethods();
    if (navigator.vibrate) navigator.vibrate(8);
  });

  $('dateBtn').onclick = function () {
    $('datePicker').value = draft.date;
    $('dateSheet').classList.remove('hidden');
  };
  $('dateCancel').onclick = function () { $('dateSheet').classList.add('hidden'); };

  $('dateSheet').addEventListener('click', function (e) {
    var b = e.target.closest('.pop-item[data-day]');
    if (b) {
      var d = new Date();
      d.setDate(d.getDate() + Number(b.dataset.day));
      draft.date = ymd(d);
      updateDateBtn();
      $('dateSheet').classList.add('hidden');
      return;
    }
    if (e.target.id === 'dateSheet') $('dateSheet').classList.add('hidden');
  });

  $('datePicker').onchange = function () {
    if (this.value) {
      draft.date = this.value;
      updateDateBtn();
      $('dateSheet').classList.add('hidden');
    }
  };

  $('noteBtn').onclick = function () {
    var input = $('noteInput');
    if (input.classList.contains('hidden')) {
      input.classList.remove('hidden');
      input.focus();
    } else {
      input.classList.add('hidden');
      input.blur();
    }
  };
  $('noteInput').oninput = function () { draft.note = this.value; };

  $('saveBtn').onclick = saveRecord;

  $('monthList').addEventListener('click', function (e) {
    var li = e.target.closest('.rec');
    if (li) openDetail(li.dataset.id);
  });

  $('prevMonth').onclick = function () { viewYM = shiftMonth(viewYM, -1); renderMonth(); };
  $('nextMonth').onclick = function () { viewYM = shiftMonth(viewYM, 1); renderMonth(); };
  $('prevYear').onclick = function () { viewY -= 1; renderYear(); };
  $('nextYear').onclick = function () { viewY += 1; renderYear(); };

  $('yearList').addEventListener('click', function (e) {
    var li = e.target.closest('.year-row');
    if (!li) return;
    viewYM = li.dataset.ym;
    showView('month');
    renderMonth();
  });

  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
    b.onclick = function () { showView(b.dataset.view); };
  });

  $('deleteBtn').onclick = deleteRecord;
  $('detailClose').onclick = function () { $('detail').classList.add('hidden'); detailId = null; };
  $('detail').addEventListener('click', function (e) {
    if (e.target.id === 'detail') { $('detail').classList.add('hidden'); detailId = null; }
  });

  $('helpBtn').onclick = function () { $('help').classList.remove('hidden'); };
  $('helpBtn2').onclick = function () { $('help').classList.remove('hidden'); };
  $('helpClose').onclick = function () { $('help').classList.add('hidden'); };
  $('help').addEventListener('click', function (e) {
    if (e.target.id === 'help') $('help').classList.add('hidden');
  });

  /* 粘贴识别 */
  $('pasteBtn').onclick = openSmart;
  $('smartClose').onclick = function () { $('smartSheet').classList.add('hidden'); };
  $('smartSheet').addEventListener('click', function (e) {
    if (e.target.id === 'smartSheet') $('smartSheet').classList.add('hidden');
  });
  $('smartText').addEventListener('input', renderSmartPreview);
  $('smartSave').onclick = saveSmart;

  $('exportBtn').onclick = exportCsv;
  $('copyBtn').onclick = copyText;

  /* 备份与恢复 */
  $('backupCodeBtn').onclick = openBackup;
  $('backupClose').onclick = function () { $('backupSheet').classList.add('hidden'); };
  $('backupSheet').addEventListener('click', function (e) {
    if (e.target.id === 'backupSheet') $('backupSheet').classList.add('hidden');
  });
  $('backupCopy').onclick = copyBackup;

  $('restoreCodeBtn').onclick = function () {
    $('restoreSheet').classList.remove('hidden');
    setTimeout(function () { $('restoreText').focus(); }, 120);
  };
  $('restoreClose').onclick = function () { $('restoreSheet').classList.add('hidden'); };
  $('restoreSheet').addEventListener('click', function (e) {
    if (e.target.id === 'restoreSheet') $('restoreSheet').classList.add('hidden');
  });
  $('restoreDo').onclick = doRestore;

  /* 安装 */
  $('installAction').onclick = doInstall;
  $('installBtn2').onclick = doInstall;
  $('installClose').onclick = function () {
    hideInstallBar();
    try { localStorage.setItem(BAR_KEY, String(Date.now())); } catch (e) { }
  };
  $('installHelpClose').onclick = function () { $('installHelp').classList.add('hidden'); };
  $('installHelp').addEventListener('click', function (e) {
    if (e.target.id === 'installHelp') $('installHelp').classList.add('hidden');
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (!isStandalone() && !barClosedRecently()) {
      showInstallBar('装到桌面，以后点图标就能记账，跟 App 一样。', '装到桌面');
    }
  });

  window.addEventListener('appinstalled', function () {
    hideInstallBar();
    toast('已装到桌面，以后点桌面图标打开');
  });

  /* 回到前台时补一次同步 */
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && cloud && cloudState !== 'syncing') syncNow();
  });

  /* ---------------- 启动 ---------------- */
  renderAll();
  showView('month');
  initInstallBar();

  whenCloudReady(function (c) {
    if (c) syncNow();
    else { cloudState = 'local'; renderDataStat(); }
  });

  function hideSplash() {
    var s = $('splash');
    if (!s) return;
    s.classList.add('out');
    setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 340);
  }
  setTimeout(hideSplash, 260);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { });
    });
  }
})();
