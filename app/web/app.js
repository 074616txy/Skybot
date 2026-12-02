/* ===== Skybot UI v2 — 前端交互（纯假数据，不调接口） ===== */
(function () {
  'use strict';

  /* ─────────────────────────────────────────
     假数据
  ───────────────────────────────────────── */
  var BOTS = [
    { id: 'b1', name: 'Bot 甲', sign: '全栈助手 · 擅长调度', status: 'online',  task: '正在分析代码结构…' },
    { id: 'b2', name: 'Bot 乙', sign: '前端专家 · 界面优化', status: 'coding',  task: '重构组件样式中' },
    { id: 'b3', name: 'Bot 丙', sign: '研究员 · 知识检索',   status: 'busy',    task: '搜索相关文献' },
    { id: 'b4', name: 'Bot 丁', sign: '测试工程师',          status: 'standby', task: '等待任务分配' },
    { id: 'b5', name: 'Bot 戊', sign: '文档助手',            status: 'offline', task: '—' },
  ];

  var STATUS_LABEL = {
    online:  { text: '在线',   cls: 'dot-online'  },
    busy:    { text: '忙碌',   cls: 'dot-busy'    },
    coding:  { text: '编码中', cls: 'dot-coding'  },
    standby: { text: '待机',   cls: 'dot-standby' },
    idle:    { text: '闲置',   cls: 'dot-idle'    },
    offline: { text: '离线',   cls: 'dot-offline' },
  };

  var STATUS_COLOR = {
    online:  'var(--s-online)',
    busy:    'var(--s-busy)',
    coding:  'var(--s-coding)',
    standby: 'var(--s-standby)',
    idle:    'var(--s-idle)',
    offline: 'var(--s-off)',
  };

  var ICONS = [
    { key:'chat',    icon:'💬', label:'聊天'  },
    { key:'search',  icon:'🔍', label:'搜索'  },
    { key:'files',   icon:'📁', label:'文件'  },
    { key:'idea',    icon:'💡', label:'灵感'  },
    { key:'note',    icon:'📝', label:'笔记'  },
    { key:'setting', icon:'⚙️', label:'调节'  },
    { key:'wardrobe',icon:'👗', label:'衣柜'  },
    { key:'msg',     icon:'✉️', label:'消息'  },
    { key:'book',    icon:'📚', label:'书'    },
    { key:'add',     icon:'＋', label:'新建'  },
  ];

  var CONVS = [
    { id:'c1', icon:'📁', name:'Q4 研究项目',    time:'2m ago',  botId:'b1' },
    { id:'c2', icon:'💬', name:'网站重设计对话',  time:'12m ago', botId:'b2' },
    { id:'c3', icon:'📄', name:'数据清洗脚本',    time:'1h ago',  botId:'b3' },
    { id:'c4', icon:'💬', name:'头脑风暴会话',    time:'3h ago',  botId:'b1' },
    { id:'c5', icon:'📁', name:'API 重构任务',    time:'昨天',    botId:'b4' },
  ];

  var PERM_OPTIONS = [
    { id:'standard', label:'标准',  desc:'默认权限' },
    { id:'strict',   label:'严格',  desc:'只读，不可执行' },
    { id:'trusted',  label:'信任',  desc:'完全权限' },
  ];

  var MODEL_OPTIONS = [
    { id:'sonnet55',  label:'Sonnet 5.5',  desc:'推荐 · 均衡' },
    { id:'opus55',    label:'Opus 5.5',    desc:'最强 · 较慢' },
    { id:'haiku55',   label:'Haiku 5.5',   desc:'快速 · 轻量' },
  ];

  var BOT_STREAM_REPLIES = [
    '好的，我来帮你分析一下这个问题。\n\n首先我们需要明确需求边界，然后逐步拆解。这里有几个关键点需要注意：\n\n1. 数据结构的一致性\n2. 边界条件的处理\n3. 错误回退机制\n\n以下是一个示例代码：\n\n```python\ndef process(data):\n    if not data:\n        return None\n    return transform(data)\n```\n\n整体思路清晰，可以直接落地。',
    '这是个很好的问题。根据当前上下文，我建议采用以下方案：\n\n- **方案 A**：简单直接，适合快速验证\n- **方案 B**：扩展性更好，适合长期维护\n\n我倾向于方案 B，因为它与现有架构更契合。需要我展开说明吗？',
    '明白了。我已经完成了相关检索，找到 3 条关联资料。\n\n核心结论：当前实现存在一个边界条件未覆盖，建议在入口处增加校验逻辑。\n\n具体位置在 `core/session_manager.py` 第 42 行附近。',
  ];

  /* 标签页状态 */
  var tabs = [
    { id: 't1', convId: 'c1', label: 'Q4 研究' },
    { id: 't2', convId: 'c2', label: '网站重设计' },
  ];
  var activeTab = 't1';
  var tabCounter = 3;

  /* 右侧面板当前 bot */
  var rpBotId = 'b1';

  /* 权限/模型选中 */
  var selPerm  = 'standard';
  var selModel = 'sonnet55';

  /* 上下文用量（假数据 0–1） */
  var ctxFraction = 0.38;

  /* 任务数据（可勾选） */
  var tasks = [
    { id: 'tk1', name: '确认 API 返回格式', done: false, group: 'needs', botId: 'b1' },
    { id: 'tk2', name: '审核 PR #42',        done: false, group: 'needs', botId: 'b2' },
    { id: 'tk3', name: '分析用户数据',       done: true,  group: 'coding', botId: 'b1' },
    { id: 'tk4', name: '重构 JSON 工具',     done: true,  group: 'coding', botId: 'b1' },
    { id: 'tk5', name: '添加类型检查',       done: false, group: 'coding', botId: 'b1' },
    { id: 'tk6', name: '补全单元测试',       done: false, group: 'testing', botId: 'b3' },
  ];

  /* 分组折叠状态 */
  var groupCollapsed = { needs: false, coding: false, testing: false };

  /* 聊天内容（按 convId） */
  var chatHistory = {
    c1: [
      { role: 'bot', text: '你好，Q4 研究项目已就绪。请告诉我你需要什么。', code: null, trace: null },
      { role: 'user', text: '先帮我看一下现有的数据结构。' },
      {
        role: 'bot',
        text: '已检索完毕。数据结构如下：',
        code: { lang: 'python', content: 'class DataModel:\n    id: str\n    payload: dict\n    created_at: datetime' },
        trace: [
          { type: 'call',   name: 'read_file',  content: '{"path": "schemas/data.py"}' },
          { type: 'result', name: 'read_file',  content: '成功读取 48 行' },
        ],
      },
    ],
    c2: [
      { role: 'bot', text: '网站重设计会话已开启。有什么设计需求？', code: null, trace: null },
    ],
    c3: [
      { role: 'bot', text: '数据清洗脚本准备就绪。', code: null, trace: null },
    ],
    c4: [
      { role: 'bot', text: '头脑风暴模式开启，畅所欲言。', code: null, trace: null },
    ],
    c5: [
      { role: 'bot', text: 'API 重构任务已分配。正在分析接口文档…', code: null, trace: null },
    ],
  };

  /* ─────────────────────────────────────────
     工具函数
  ───────────────────────────────────────── */
  function qs(sel, root) { return (root || document).querySelector(sel); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls)  e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function statusDot(status) {
    var d = el('span', 'status-dot ' + (STATUS_LABEL[status] || STATUS_LABEL.offline).cls);
    return d;
  }

  /* ─────────────────────────────────────────
     图标轨 Zone 2
  ───────────────────────────────────────── */
  function buildIconRail() {
    var list = qs('#iconList');
    list.innerHTML = '';
    ICONS.forEach(function (ic, i) {
      var btn = el('button', 'icon-btn' + (i === 0 ? ' active' : ''));
      btn.type = 'button';
      btn.title = ic.label;
      btn.setAttribute('aria-label', ic.label);
      btn.textContent = ic.icon;
      btn.addEventListener('click', function () {
        list.querySelectorAll('.icon-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
      });
      list.appendChild(btn);
    });
  }

  /* ─────────────────────────────────────────
     Zone 4 Bot 状态区
  ───────────────────────────────────────── */
  function buildBotStrip() {
    var strip = qs('#botStrip');
    strip.innerHTML = '';

    BOTS.forEach(function (bot) {
      var wrap = el('div', 'strip-avatar');
      wrap.style.backgroundImage = "url('/ui/static/dog-avatar.png')";
      wrap.appendChild(statusDot(bot.status));
      strip.appendChild(wrap);
    });

    var hint = el('span', 'strip-expand-hint', '▾');
    strip.appendChild(hint);

    strip.addEventListener('click', toggleBotCards);
    strip.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleBotCards(); }
    });
  }

  function buildBotCards() {
    var container = qs('#botCards');
    container.innerHTML = '';

    BOTS.forEach(function (bot) {
      var card = el('div', 'bot-card');

      var avatar = el('div', 'card-avatar');
      var dot = statusDot(bot.status);
      dot.style.position = 'absolute';
      dot.style.bottom = '0'; dot.style.right = '0';
      avatar.appendChild(dot);
      card.appendChild(avatar);

      var info = el('div', 'card-info');

      var name = el('div', 'card-name', bot.name);
      info.appendChild(name);

      var sign = el('div', 'card-sign', bot.sign);
      info.appendChild(sign);

      var stRow = el('div', 'card-status-text');
      var sd = statusDot(bot.status);
      sd.style.position = 'static';
      sd.style.width = '7px'; sd.style.height = '7px';
      sd.style.border = 'none';
      stRow.appendChild(sd);
      var stLabel = el('span');
      stLabel.style.color = STATUS_COLOR[bot.status] || 'var(--text-muted)';
      stLabel.textContent = (STATUS_LABEL[bot.status] || STATUS_LABEL.offline).text;
      stRow.appendChild(stLabel);
      info.appendChild(stRow);

      var task = el('div', 'card-task', bot.task);
      info.appendChild(task);

      card.appendChild(info);
      container.appendChild(card);
    });

    var addRow = el('div', 'card-add');
    addRow.tabIndex = 0;
    addRow.setAttribute('role', 'button');
    addRow.textContent = '＋  新增 Bot';
    addRow.setAttribute('title', '新增 Bot（预留位）');
    container.appendChild(addRow);
  }

  function toggleBotCards() {
    var strip = qs('#botStrip');
    var cards = qs('#botCards');
    var isOpen = strip.getAttribute('aria-expanded') === 'true';
    if (isOpen) {
      strip.setAttribute('aria-expanded', 'false');
      cards.setAttribute('aria-hidden', 'true');
      cards.classList.remove('expanded');
    } else {
      strip.setAttribute('aria-expanded', 'true');
      cards.setAttribute('aria-hidden', 'false');
      cards.classList.add('expanded');
    }
  }

  /* ─────────────────────────────────────────
     Zone 6 会话列表
  ───────────────────────────────────────── */
  function buildConvList() {
    var list = qs('#convList');
    list.innerHTML = '';
    CONVS.forEach(function (c) {
      var li = el('li', 'conv-item' + (c.id === getActiveConvId() ? ' active' : ''));
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', c.id === getActiveConvId() ? 'true' : 'false');
      li.tabIndex = 0;

      li.appendChild(el('span', 'conv-icon', c.icon));
      li.appendChild(el('span', 'conv-name', c.name));
      li.appendChild(el('span', 'conv-time', c.time));

      li.addEventListener('click', function () { switchToConv(c.id); });
      li.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') switchToConv(c.id);
      });
      list.appendChild(li);
    });
  }

  function getActiveConvId() {
    var tab = tabs.find(function (t) { return t.id === activeTab; });
    return tab ? tab.convId : null;
  }

  function switchToConv(convId) {
    var tab = tabs.find(function (t) { return t.id === activeTab; });
    if (tab) tab.convId = convId;
    var conv = CONVS.find(function (c) { return c.id === convId; });
    if (conv) {
      var tab2 = tabs.find(function (t) { return t.id === activeTab; });
      if (tab2) { tab2.label = conv.name.length > 8 ? conv.name.slice(0,8) + '…' : conv.name; }
      rpBotId = conv.botId;
    }
    renderAll();
  }

  /* ─────────────────────────────────────────
     Zone 8/9 标签页
  ───────────────────────────────────────── */
  function buildTabBar() {
    var bar = qs('#tabBar');
    bar.innerHTML = '';
    tabs.forEach(function (tab) {
      var item = el('div', 'tab-item' + (tab.id === activeTab ? ' active' : ''));
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
      item.tabIndex = tab.id === activeTab ? 0 : -1;

      var nameSpan = el('span', '', tab.label);
      item.appendChild(nameSpan);

      if (tabs.length > 1) {
        var closeBtn = el('span', 'tab-close', '×');
        closeBtn.setAttribute('aria-label', '关闭标签页 ' + tab.label);
        closeBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          closeTab(tab.id);
        });
        item.appendChild(closeBtn);
      }

      item.addEventListener('click', function () { switchTab(tab.id); });
      bar.appendChild(item);
    });
  }

  function switchTab(tabId) {
    activeTab = tabId;
    var tab = tabs.find(function (t) { return t.id === tabId; });
    if (tab) {
      var conv = CONVS.find(function (c) { return c.id === tab.convId; });
      if (conv) rpBotId = conv.botId;
    }
    renderAll();
  }

  function closeTab(tabId) {
    var idx = tabs.findIndex(function (t) { return t.id === tabId; });
    tabs.splice(idx, 1);
    if (activeTab === tabId) {
      activeTab = tabs[Math.max(0, idx - 1)].id;
    }
    renderAll();
  }

  function addTab() {
    var newId = 't' + (++tabCounter);
    var conv = CONVS[tabCounter % CONVS.length];
    tabs.push({ id: newId, convId: conv.id, label: conv.name.slice(0, 7) + '…' });
    activeTab = newId;
    rpBotId = conv.botId;
    renderAll();
  }

  /* ─────────────────────────────────────────
     Zone 8 顶栏 Bot 信息
  ───────────────────────────────────────── */
  function renderChatTitleInfo() {
    var convId = getActiveConvId();
    var conv = CONVS.find(function (c) { return c.id === convId; });
    var bot = conv ? BOTS.find(function (b) { return b.id === conv.botId; }) : null;

    var nameEl = qs('#botTitleName');
    var tagsEl = qs('#botTitleTags');
    nameEl.textContent = bot ? bot.name : '—';
    tagsEl.innerHTML = '';

    if (bot) {
      var st = STATUS_LABEL[bot.status] || STATUS_LABEL.offline;
      var chip = el('span', 'tag-chip', st.text);
      chip.style.color = STATUS_COLOR[bot.status] || 'var(--text-muted)';
      tagsEl.appendChild(chip);
      tagsEl.appendChild(el('span', 'tag-chip', '协调中枢'));
    }
  }

  /* ─────────────────────────────────────────
     Zone 10–13 聊天消息
  ───────────────────────────────────────── */
  function renderChatBody() {
    var body = qs('#chatBody');
    body.innerHTML = '';
    var convId = getActiveConvId();
    var history = chatHistory[convId] || [];
    history.forEach(function (msg) { appendMsg(msg, body); });
    body.scrollTop = body.scrollHeight;
  }

  function appendMsg(msg, body) {
    if (!body) body = qs('#chatBody');
    var row = el('div', 'msg-row ' + (msg.role === 'user' ? 'msg-user' : 'msg-bot'));

    var avatar = el('div', 'msg-avatar');
    row.appendChild(avatar);

    var bubble = el('div', 'msg-bubble');

    // 正文（段落）
    if (msg.text) {
      var textLines = msg.text.split('\n');
      var current = '';
      textLines.forEach(function (line) {
        if (line === '') {
          if (current) { bubble.appendChild(el('p', '', current)); current = ''; }
        } else {
          current += (current ? '\n' : '') + line;
        }
      });
      if (current) bubble.appendChild(el('p', '', current));
    }

    // 代码块
    if (msg.code) {
      var wrap = el('div', 'code-block-wrap');
      var bar = el('div', 'code-block-bar');
      bar.appendChild(el('span', '', msg.code.lang || 'code'));
      var copyBtn = el('button', 'code-copy-btn', '复制');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', function () { copyCode(copyBtn, msg.code.content); });
      bar.appendChild(copyBtn);
      wrap.appendChild(bar);
      var pre = el('pre', 'code-content', msg.code.content);
      wrap.appendChild(pre);
      bubble.appendChild(wrap);
    }

    // Trace 折叠卡
    if (msg.trace && msg.trace.length) {
      bubble.appendChild(buildTraceCard(msg.trace));
    }

    row.appendChild(bubble);
    body.appendChild(row);
  }

  function buildTraceCard(trace) {
    var details = document.createElement('details');
    details.className = 'trace-card';

    var summary = el('summary');
    summary.innerHTML = '<span class="trace-arrow">▶</span> 工具调用 · ' + trace.length + ' 步';
    details.appendChild(summary);

    var steps = el('div', 'trace-steps');
    trace.forEach(function (s) {
      var step = el('div', 'trace-step ' + (s.type || 'result'));
      step.textContent = (s.type === 'call' ? '▸ 调用 ' : '◂ 结果 ') + (s.name || '') + (s.content ? ' — ' + s.content : '');
      steps.appendChild(step);
    });
    details.appendChild(steps);
    return details;
  }

  function copyCode(btn, text) {
    if (!navigator.clipboard) {
      btn.textContent = '不支持'; return;
    }
    navigator.clipboard.writeText(text).then(function () {
      btn.textContent = '已复制';
      btn.classList.add('copied');
      setTimeout(function () { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1800);
    }).catch(function () { btn.textContent = '失败'; });
  }

  /* 流式逐字模拟 */
  function simulateStream(text, onDone) {
    var body = qs('#chatBody');
    var row = el('div', 'msg-row msg-bot');
    var avatar = el('div', 'msg-avatar');
    row.appendChild(avatar);
    var bubble = el('div', 'msg-bubble stream-cursor');
    var textNode = document.createTextNode('');
    bubble.appendChild(textNode);
    row.appendChild(bubble);
    body.appendChild(row);
    body.scrollTop = body.scrollHeight;

    var i = 0;
    var delay = 22;

    function tick() {
      if (i < text.length) {
        textNode.textContent += text[i++];
        body.scrollTop = body.scrollHeight;
        setTimeout(tick, delay + (Math.random() * 18));
      } else {
        bubble.classList.remove('stream-cursor');
        if (onDone) onDone(bubble, textNode.textContent);
      }
    }
    setTimeout(tick, 120);
  }

  /* ─────────────────────────────────────────
     Zone 14–19 输入工具条
  ───────────────────────────────────────── */
  function buildToolbar() {
    // 权限下拉
    var dropPerm = qs('#dropPerm');
    dropPerm.innerHTML = '';
    PERM_OPTIONS.forEach(function (opt) {
      var li = el('li', 'drop-item' + (opt.id === selPerm ? ' selected' : ''));
      li.setAttribute('role', 'menuitem');
      li.tabIndex = -1;
      var check = el('span', 'drop-check', '✓');
      li.appendChild(check);
      li.appendChild(el('span', '', opt.label + ' — ' + opt.desc));
      li.addEventListener('click', function () {
        selPerm = opt.id;
        qs('#permLabel').textContent = opt.label;
        closeAllDrops();
        buildToolbar();
      });
      dropPerm.appendChild(li);
    });

    // 模型下拉
    var dropModel = qs('#dropModel');
    dropModel.innerHTML = '';
    MODEL_OPTIONS.forEach(function (opt) {
      var li = el('li', 'drop-item' + (opt.id === selModel ? ' selected' : ''));
      li.setAttribute('role', 'menuitem');
      li.tabIndex = -1;
      var check = el('span', 'drop-check', '✓');
      li.appendChild(check);
      li.appendChild(el('span', '', opt.label + ' — ' + opt.desc));
      li.addEventListener('click', function () {
        selModel = opt.id;
        qs('#modelLabel').textContent = opt.label;
        closeAllDrops();
        buildToolbar();
      });
      dropModel.appendChild(li);
    });

    // 上下文用量
    var pct = Math.round(ctxFraction * 100);
    qs('#ctxBar').style.width = pct + '%';
    // 把 ctx-bar 包在 track 里（首次创建 track 结构）
    var meter = qs('#ctxMeter');
    if (!meter.querySelector('.ctx-bar-track')) {
      var track = el('div', 'ctx-bar-track');
      var bar = qs('#ctxBar');
      bar.parentNode.insertBefore(track, bar);
      track.appendChild(bar);
    }
    var total = selModel === 'haiku55' ? '32k' : selModel === 'opus55' ? '200k' : '64k';
    var used = Math.round(ctxFraction * parseInt(total));
    qs('#ctxText').textContent = used + ' / ' + total;
  }

  function closeAllDrops() {
    document.querySelectorAll('.dropdown-menu.open').forEach(function (m) { m.classList.remove('open'); });
    document.querySelectorAll('[aria-expanded="true"].toolbar-btn').forEach(function (b) {
      b.setAttribute('aria-expanded', 'false');
    });
  }

  function toggleDrop(btnId, menuId) {
    var btn  = qs('#' + btnId);
    var menu = qs('#' + menuId);
    var isOpen = menu.classList.contains('open');
    closeAllDrops();
    if (!isOpen) {
      menu.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  /* ─────────────────────────────────────────
     Zone 20 右侧面板
  ───────────────────────────────────────── */
  function renderRightPanel() {
    var bot = BOTS.find(function (b) { return b.id === rpBotId; }) || BOTS[0];
    qs('#rpName').textContent = bot.name;

    var stEl = qs('#rpStatus');
    stEl.innerHTML = '';
    var dot = statusDot(bot.status);
    dot.style.position = 'static'; dot.style.border = 'none';
    dot.style.width = '7px'; dot.style.height = '7px';
    stEl.appendChild(dot);
    var stTxt = el('span');
    stTxt.style.color = STATUS_COLOR[bot.status];
    stTxt.textContent = (STATUS_LABEL[bot.status] || STATUS_LABEL.offline).text + ' — ' + bot.task;
    stEl.appendChild(stTxt);

    renderTaskList(bot.id);
  }

  function renderTaskList(botId) {
    var container = qs('#rpTaskList');
    container.innerHTML = '';

    var groups = [
      { key: 'needs',   title: '需要你处理', needsAction: true },
      { key: 'coding',  title: '编码任务',   needsAction: false },
      { key: 'testing', title: '测试 & QA',  needsAction: false },
    ];

    groups.forEach(function (g) {
      var groupTasks = tasks.filter(function (t) { return t.group === g.key && t.botId === botId; });
      if (!groupTasks.length && g.key !== 'needs') return;
      var needsCount = g.key === 'needs' ? groupTasks.filter(function (t) { return !t.done; }).length : 0;

      var groupEl = el('div', 'task-group' + (groupCollapsed[g.key] ? ' collapsed' : ''));

      var header = el('div', 'task-group-header');
      header.setAttribute('role', 'button');
      header.tabIndex = 0;
      header.appendChild(el('span', 'group-arrow', '▾'));
      header.appendChild(el('span', 'group-title', g.title));
      if (g.needsAction && needsCount > 0) {
        header.appendChild(el('span', 'group-count', String(needsCount)));
      } else {
        header.appendChild(el('span', 'group-count-normal', groupTasks.length + '/' + groupTasks.length));
      }

      header.addEventListener('click', function () {
        groupCollapsed[g.key] = !groupCollapsed[g.key];
        groupEl.classList.toggle('collapsed');
        setItemsMaxHeight(itemsEl, groupEl);
      });
      header.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') header.click();
      });
      groupEl.appendChild(header);

      var itemsEl = el('div', 'task-items');
      groupTasks.forEach(function (task) {
        itemsEl.appendChild(buildTaskItem(task, g.needsAction, botId));
      });
      groupEl.appendChild(itemsEl);
      container.appendChild(groupEl);
      // 插入 DOM 后再量 scrollHeight，否则值为 0
      setItemsMaxHeight(itemsEl, groupEl);
    });
  }

  function setItemsMaxHeight(itemsEl, groupEl) {
    if (groupEl.classList.contains('collapsed')) {
      itemsEl.style.maxHeight = '0';
    } else {
      itemsEl.style.maxHeight = itemsEl.scrollHeight + 'px';
    }
  }

  function buildTaskItem(task, needsAction, botId) {
    var item = el('div', 'task-item' + (task.done ? ' done' : ''));

    var check = el('div', 'task-check', task.done ? '✓' : '');
    check.setAttribute('role', 'checkbox');
    check.setAttribute('aria-checked', task.done ? 'true' : 'false');
    check.tabIndex = 0;
    check.addEventListener('click', function () {
      task.done = !task.done;
      ctxFraction = Math.min(1, ctxFraction + (task.done ? 0.03 : -0.03));
      renderRightPanel();
      buildToolbar();
    });
    check.addEventListener('keydown', function (e) { if (e.key === 'Enter') check.click(); });
    item.appendChild(check);

    var nameWrap = el('div', '');
    nameWrap.style.flex = '1';
    nameWrap.style.minWidth = '0';
    nameWrap.appendChild(el('div', 'task-name', task.name));
    if (needsAction && !task.done) {
      var actionBtn = el('button', 'needs-action-btn', '确认处理');
      actionBtn.type = 'button';
      actionBtn.addEventListener('click', function () {
        task.done = true;
        renderRightPanel();
      });
      nameWrap.appendChild(actionBtn);
    }
    item.appendChild(nameWrap);

    var badge = el('span', 'task-status-badge');
    if (task.done) {
      badge.className = 'task-status-badge badge-done';
      badge.textContent = '完成';
    } else if (needsAction) {
      badge.className = 'task-status-badge badge-need';
      badge.textContent = '待处理';
    } else {
      badge.className = 'task-status-badge badge-ongoing';
      badge.textContent = '进行中';
    }
    item.appendChild(badge);

    return item;
  }

  /* ─────────────────────────────────────────
     右侧标签切换
  ───────────────────────────────────────── */
  function bindRpTabs() {
    document.querySelectorAll('.rp-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.rp-tab').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
      });
    });
  }

  /* ─────────────────────────────────────────
     发送消息 + 流式模拟
  ───────────────────────────────────────── */
  function bindSend() {
    var input   = qs('#msgInput');
    var sendBtn = qs('#sendBtn');

    function doSend() {
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.style.height = '';
      sendBtn.disabled = true;

      var convId = getActiveConvId();
      if (!chatHistory[convId]) chatHistory[convId] = [];
      chatHistory[convId].push({ role: 'user', text: text });

      var body = qs('#chatBody');
      var userRow = el('div', 'msg-row msg-user');
      userRow.appendChild(el('div', 'msg-avatar'));
      var userBubble = el('div', 'msg-bubble');
      userBubble.appendChild(el('p', '', text));
      userRow.appendChild(userBubble);
      body.appendChild(userRow);
      body.scrollTop = body.scrollHeight;

      ctxFraction = Math.min(0.98, ctxFraction + 0.04);
      buildToolbar();

      var reply = BOT_STREAM_REPLIES[Math.floor(Math.random() * BOT_STREAM_REPLIES.length)];

      setTimeout(function () {
        simulateStream(reply, function () {
          chatHistory[convId].push({ role: 'bot', text: reply });
          ctxFraction = Math.min(0.98, ctxFraction + 0.06);
          buildToolbar();
          sendBtn.disabled = false;
          input.focus();
        });
      }, 300);
    }

    sendBtn.addEventListener('click', doSend);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault(); doSend();
      }
    });
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    });
  }

  /* ─────────────────────────────────────────
     点击外部关闭下拉
  ───────────────────────────────────────── */
  function bindGlobalClose() {
    document.addEventListener('click', function (e) {
      var inDrop = e.target.closest('.dropdown-wrap');
      if (!inDrop) closeAllDrops();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAllDrops();
    });
  }

  /* ─────────────────────────────────────────
     主渲染
  ───────────────────────────────────────── */
  function renderAll() {
    buildBotStrip();
    buildBotCards();
    buildConvList();
    buildTabBar();
    renderChatTitleInfo();
    renderChatBody();
    renderRightPanel();
    buildToolbar();
  }

  /* ─────────────────────────────────────────
     初始化
  ───────────────────────────────────────── */
  function init() {
    buildIconRail();
    renderAll();

    // Zone 9 新建标签
    qs('#tabAdd').addEventListener('click', addTab);

    // 附加文件（占位提示）
    qs('#btnAttach').addEventListener('click', function () {
      alert('附加文件功能预留位（第三阶段联通后端后启用）');
    });

    // 权限/模型下拉
    qs('#btnPerm').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleDrop('btnPerm', 'dropPerm');
    });
    qs('#btnModel').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleDrop('btnModel', 'dropModel');
    });

    bindRpTabs();
    bindSend();
    bindGlobalClose();

    qs('#msgInput').focus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
