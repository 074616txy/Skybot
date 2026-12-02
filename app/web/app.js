/* ===== Skybot UI v3 — 外壳导航 + 可拖面板 + 去框化 ===== */
(function () {
  'use strict';

  /* ─────────────────────────────────────────
     存储键
  ───────────────────────────────────────── */
  var KEY_LEFT_W   = 'skybot.leftW';
  var KEY_RIGHT_W  = 'skybot.rightW';
  var KEY_RAIL_SLM = 'skybot.railSlim';

  /* ─────────────────────────────────────────
     假数据
  ───────────────────────────────────────── */
  var BOTS = [
    { id:'b1', name:'Bot 甲', sign:'全栈助手 · 擅长调度',   status:'online',  task:'正在分析代码结构…',   model:'Sonnet 5.5', dept:'协调' },
    { id:'b2', name:'Bot 乙', sign:'前端专家 · 界面优化',   status:'coding',  task:'重构组件样式中',       model:'Haiku 5.5',  dept:'前端' },
    { id:'b3', name:'Bot 丙', sign:'研究员 · 知识检索',     status:'busy',    task:'搜索相关文献',         model:'Opus 5.5',   dept:'研究' },
    { id:'b4', name:'Bot 丁', sign:'测试工程师',             status:'standby', task:'等待任务分配',         model:'Haiku 5.5',  dept:'测试' },
    { id:'b5', name:'Bot 戊', sign:'文档助手',               status:'offline', task:'—',                   model:'Sonnet 5.5', dept:'文档' },
  ];

  var STATUS_META = {
    online:  { text:'在线',   cls:'dot-online'  },
    busy:    { text:'忙碌',   cls:'dot-busy'    },
    coding:  { text:'编码中', cls:'dot-coding'  },
    standby: { text:'待机',   cls:'dot-standby' },
    idle:    { text:'闲置',   cls:'dot-idle'    },
    offline: { text:'离线',   cls:'dot-offline' },
  };
  var STATUS_COLOR = {
    online:'var(--s-online)', busy:'var(--s-busy)', coding:'var(--s-coding)',
    standby:'var(--s-standby)', idle:'var(--s-idle)', offline:'var(--s-off)',
  };

  var CONVS = [
    { id:'c1', icon:'📁', name:'Q4 研究项目',   time:'2m ago',  botId:'b1' },
    { id:'c2', icon:'💬', name:'网站重设计对话', time:'12m ago', botId:'b2' },
    { id:'c3', icon:'📄', name:'数据清洗脚本',   time:'1h ago',  botId:'b3' },
    { id:'c4', icon:'💬', name:'头脑风暴会话',   time:'3h ago',  botId:'b1' },
    { id:'c5', icon:'📁', name:'API 重构任务',   time:'昨天',    botId:'b4' },
  ];

  var PERM_OPTIONS = [
    { id:'standard', label:'标准',  desc:'默认权限' },
    { id:'strict',   label:'严格',  desc:'只读，不可执行' },
    { id:'trusted',  label:'信任',  desc:'完全权限' },
  ];
  var MODEL_OPTIONS = [
    { id:'sonnet55', label:'Sonnet 5.5', desc:'推荐 · 均衡' },
    { id:'opus55',   label:'Opus 5.5',   desc:'最强 · 较慢' },
    { id:'haiku55',  label:'Haiku 5.5',  desc:'快速 · 轻量' },
  ];

  var BOT_REPLIES = [
    '好的，我来帮你分析一下这个问题。\n\n首先我们需要明确需求边界，然后逐步拆解。这里有几个关键点：\n\n1. 数据结构的一致性\n2. 边界条件的处理\n3. 错误回退机制\n\n以下是一个示例代码：\n\n```python\ndef process(data):\n    if not data:\n        return None\n    return transform(data)\n```\n\n整体思路清晰，可以直接落地。',
    '这是个好问题。根据当前上下文，我建议采用以下方案：\n\n- **方案 A**：简单直接，适合快速验证\n- **方案 B**：扩展性更好，适合长期维护\n\n我倾向于方案 B，它与现有架构更契合。需要展开说明吗？',
    '明白了。我已完成相关检索，找到 3 条关联资料。\n\n核心结论：当前实现存在一个边界条件未覆盖，建议在入口处增加校验逻辑。',
  ];

  /* 标签页状态 */
  var tabs = [
    { id:'t1', convId:'c1', label:'Q4 研究' },
    { id:'t2', convId:'c2', label:'网站重设计' },
  ];
  var activeTab  = 't1';
  var tabCnt     = 3;
  var rpBotId    = 'b1';
  var selPerm    = 'standard';
  var selModel   = 'sonnet55';
  var ctxFrac    = 0.38;

  var tasks = [
    { id:'tk1', name:'确认 API 返回格式', done:false, group:'needs',   botId:'b1' },
    { id:'tk2', name:'审核 PR #42',       done:false, group:'needs',   botId:'b2' },
    { id:'tk3', name:'分析用户数据',       done:true,  group:'coding',  botId:'b1' },
    { id:'tk4', name:'重构 JSON 工具',     done:true,  group:'coding',  botId:'b1' },
    { id:'tk5', name:'添加类型检查',       done:false, group:'coding',  botId:'b1' },
    { id:'tk6', name:'补全单元测试',       done:false, group:'testing', botId:'b3' },
  ];
  var groupCollapsed = { needs:false, coding:false, testing:false };

  var chatHistory = {
    c1: [
      { role:'bot', text:'你好，Q4 研究项目已就绪。请告诉我你需要什么。', code:null, trace:null },
      { role:'user', text:'先帮我看一下现有的数据结构。' },
      { role:'bot', text:'已检索完毕。数据结构如下：',
        code:{ lang:'python', content:'class DataModel:\n    id: str\n    payload: dict\n    created_at: datetime' },
        trace:[
          { type:'call',   name:'read_file', content:'{"path": "schemas/data.py"}' },
          { type:'result', name:'read_file', content:'成功读取 48 行' },
        ]},
    ],
    c2:[{ role:'bot', text:'网站重设计会话已开启。有什么设计需求？', code:null, trace:null }],
    c3:[{ role:'bot', text:'数据清洗脚本准备就绪。', code:null, trace:null }],
    c4:[{ role:'bot', text:'头脑风暴模式开启，畅所欲言。', code:null, trace:null }],
    c5:[{ role:'bot', text:'API 重构任务已分配。', code:null, trace:null }],
  };

  /* ─────────────────────────────────────────
     工具函数
  ───────────────────────────────────────── */
  function qs(sel, root) { return (root||document).querySelector(sel); }
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  }
  function dotEl(status) {
    var d = el('span','status-dot ' + (STATUS_META[status]||STATUS_META.offline).cls);
    return d;
  }
  function store(k,v){ try{ localStorage.setItem(k,v); }catch(e){} }
  function load(k,def){ try{ var v=localStorage.getItem(k); return v!==null?v:def; }catch(e){ return def; } }

  /* ─────────────────────────────────────────
     页面导航（全局外壳）
  ───────────────────────────────────────── */
  var currentPage = 'chat';

  function switchPage(pageKey) {
    var target = qs('#page-' + pageKey) || qs('#page-wip');
    var current = qs('.page.active');

    if (target === current) return;

    // 更新图标轨选中态
    document.querySelectorAll('.icon-btn[data-page]').forEach(function(b){
      b.classList.toggle('active', b.dataset.page === pageKey);
    });

    if (current) {
      current.classList.remove('active');
      current.style.opacity = '0';
    }
    target.classList.add('active');
    // 触发重绘后淡入
    requestAnimationFrame(function(){
      requestAnimationFrame(function(){
        target.style.opacity = '1';
      });
    });
    currentPage = pageKey;
  }

  function bindIconNav() {
    document.querySelectorAll('.icon-btn[data-page]').forEach(function(btn){
      btn.addEventListener('click', function(){
        switchPage(btn.dataset.page);
      });
    });
  }

  /* ─────────────────────────────────────────
     图标轨宽度切换
  ───────────────────────────────────────── */
  function initRail() {
    var rail = qs('#iconRail');
    var slim = load(KEY_RAIL_SLM,'false') === 'true';
    if (slim) rail.classList.add('slim');

    qs('#railToggle').addEventListener('click', function(){
      slim = !slim;
      rail.classList.toggle('slim', slim);
      store(KEY_RAIL_SLM, slim);
    });
  }

  /* ─────────────────────────────────────────
     可拖面板（左 / 右）
  ───────────────────────────────────────── */
  function initDrag() {
    var leftPanel  = qs('#leftPanel');
    var rightPanel = qs('#rightPanel');

    // 恢复存储的宽度
    var storedL = parseInt(load(KEY_LEFT_W, ''));
    var storedR = parseInt(load(KEY_RIGHT_W, ''));
    var rootStyle = document.documentElement.style;

    if (storedL >= 160 && storedL <= 255) {
      leftPanel.style.width = storedL + 'px';
      rootStyle.setProperty('--left-w', storedL + 'px');
    }
    if (storedR >= 140 && storedR <= 265) {
      rightPanel.style.width = storedR + 'px';
      rootStyle.setProperty('--right-w', storedR + 'px');
    }

    function makeDraggable(handle, panel, side) {
      var dragging = false;
      var startX = 0;
      var startW = 0;
      var minW = side === 'left' ? 160 : 140;
      var maxW = side === 'left' ? 255 : 265;

      handle.addEventListener('mousedown', function(e){
        dragging = true;
        startX = e.clientX;
        startW = panel.getBoundingClientRect().width;
        handle.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        e.preventDefault();
      });

      document.addEventListener('mousemove', function(e){
        if (!dragging) return;
        var dx = side === 'left'
          ? e.clientX - startX
          : startX - e.clientX;
        var newW = Math.min(maxW, Math.max(minW, startW + dx));
        panel.style.width = newW + 'px';
        rootStyle.setProperty(side === 'left' ? '--left-w' : '--right-w', newW + 'px');
      });

      document.addEventListener('mouseup', function(){
        if (!dragging) return;
        dragging = false;
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        var w = Math.round(panel.getBoundingClientRect().width);
        store(side === 'left' ? KEY_LEFT_W : KEY_RIGHT_W, w);
      });
    }

    makeDraggable(qs('#dragLeft'),  leftPanel,  'left');
    makeDraggable(qs('#dragRight'), rightPanel, 'right');
  }

  /* ─────────────────────────────────────────
     Zone 4 Bot 状态区
  ───────────────────────────────────────── */
  function buildBotStrip() {
    var strip = qs('#botStrip');
    strip.innerHTML = '';
    BOTS.forEach(function(bot){
      var wrap = el('div','strip-avatar');
      wrap.appendChild(dotEl(bot.status));
      strip.appendChild(wrap);
    });
    strip.appendChild(el('span','strip-expand-hint','▾'));
    strip.addEventListener('click', toggleBotCards);
    strip.addEventListener('keydown', function(e){
      if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggleBotCards(); }
    });
  }

  function buildBotCards() {
    var c = qs('#botCards');
    c.innerHTML = '';
    BOTS.forEach(function(bot){
      var card = el('div','bot-card');
      var av = el('div','card-avatar');
      var sd = dotEl(bot.status);
      sd.style.cssText = 'position:absolute;bottom:0;right:0;border:2px solid var(--bg-raised)';
      av.appendChild(sd);
      card.appendChild(av);
      var info = el('div','card-info');
      info.appendChild(el('div','card-name',bot.name));
      info.appendChild(el('div','card-sign',bot.sign));
      var stRow = el('div','card-status-text');
      var sd2 = el('span','status-dot '+STATUS_META[bot.status].cls);
      sd2.style.cssText = 'position:static;width:6px;height:6px;border:none';
      var stTxt = el('span');
      stTxt.style.color = STATUS_COLOR[bot.status];
      stTxt.textContent = STATUS_META[bot.status].text;
      stRow.appendChild(sd2); stRow.appendChild(stTxt);
      info.appendChild(stRow);
      info.appendChild(el('div','card-task',bot.task));
      card.appendChild(info);
      c.appendChild(card);
    });
    var addRow = el('div','card-add','＋  新增 Bot');
    addRow.tabIndex = 0; addRow.setAttribute('role','button');
    c.appendChild(addRow);
  }

  function toggleBotCards() {
    var strip = qs('#botStrip');
    var cards = qs('#botCards');
    var open = strip.getAttribute('aria-expanded') === 'true';
    strip.setAttribute('aria-expanded', !open);
    cards.setAttribute('aria-hidden', open);
    cards.classList.toggle('expanded', !open);
  }

  /* ─────────────────────────────────────────
     Zone 6 会话列表
  ───────────────────────────────────────── */
  function getActiveConvId() {
    var t = tabs.find(function(t){ return t.id===activeTab; });
    return t ? t.convId : null;
  }

  function buildConvList() {
    var list = qs('#convList'); list.innerHTML = '';
    var cid = getActiveConvId();
    CONVS.forEach(function(c){
      var li = el('li','conv-item'+(c.id===cid?' active':''));
      li.setAttribute('role','option');
      li.setAttribute('aria-selected', c.id===cid ? 'true':'false');
      li.tabIndex = 0;
      li.appendChild(el('span','conv-icon',c.icon));
      li.appendChild(el('span','conv-name',c.name));
      li.appendChild(el('span','conv-time',c.time));
      li.addEventListener('click', function(){ switchConv(c.id); });
      li.addEventListener('keydown', function(e){ if(e.key==='Enter') switchConv(c.id); });
      list.appendChild(li);
    });
  }

  function switchConv(convId) {
    var t = tabs.find(function(t){ return t.id===activeTab; });
    if (t) t.convId = convId;
    var conv = CONVS.find(function(c){ return c.id===convId; });
    if (conv) {
      if (t) t.label = conv.name.length>8 ? conv.name.slice(0,8)+'…' : conv.name;
      rpBotId = conv.botId;
    }
    renderChat();
  }

  /* ─────────────────────────────────────────
     Zone 8/9 标签页
  ───────────────────────────────────────── */
  function buildTabBar() {
    var bar = qs('#tabBar'); bar.innerHTML = '';
    tabs.forEach(function(tab){
      var item = el('div','tab-item'+(tab.id===activeTab?' active':''));
      item.setAttribute('role','tab');
      item.setAttribute('aria-selected', tab.id===activeTab ? 'true':'false');
      item.tabIndex = tab.id===activeTab ? 0 : -1;
      item.appendChild(el('span','',tab.label));
      if (tabs.length > 1) {
        var x = el('span','tab-close','×');
        x.setAttribute('aria-label','关闭 '+tab.label);
        x.addEventListener('click', function(e){ e.stopPropagation(); closeTab(tab.id); });
        item.appendChild(x);
      }
      item.addEventListener('click', function(){ switchTab(tab.id); });
      bar.appendChild(item);
    });
  }

  function switchTab(id) {
    activeTab = id;
    var t = tabs.find(function(t){ return t.id===id; });
    if (t) {
      var c = CONVS.find(function(c){ return c.id===t.convId; });
      if (c) rpBotId = c.botId;
    }
    renderChat();
  }

  function closeTab(id) {
    var idx = tabs.findIndex(function(t){ return t.id===id; });
    tabs.splice(idx, 1);
    if (activeTab === id) activeTab = tabs[Math.max(0,idx-1)].id;
    renderChat();
  }

  function addTab() {
    var newId = 't'+(++tabCnt);
    var conv = CONVS[tabCnt % CONVS.length];
    tabs.push({ id:newId, convId:conv.id, label:conv.name.slice(0,7)+'…' });
    activeTab = newId; rpBotId = conv.botId;
    renderChat();
  }

  /* ─────────────────────────────────────────
     Bot 胶囊
  ───────────────────────────────────────── */
  function renderBotCapsule() {
    var cid = getActiveConvId();
    var conv = CONVS.find(function(c){ return c.id===cid; });
    var bot  = conv ? BOTS.find(function(b){ return b.id===conv.botId; }) : null;
    if (!bot) return;
    qs('#capsuleName').textContent  = bot.name;
    var st = STATUS_META[bot.status] || STATUS_META.offline;
    qs('#capsuleBadge').textContent = st.text + ' · ' + (bot.dept||'');
    qs('#capsuleBadge').style.color = STATUS_COLOR[bot.status] || 'var(--accent)';
  }

  /* ─────────────────────────────────────────
     Zone 10–13 消息
  ───────────────────────────────────────── */
  function renderChatBody() {
    var inner = qs('#chatBodyInner');
    if (!inner) {
      // fallback：直接用 chatBody
      var body = qs('#chatBody'); body.innerHTML = '';
      var cid = getActiveConvId();
      (chatHistory[cid]||[]).forEach(function(msg){ appendMsgEl(msg, body); });
      body.scrollTop = body.scrollHeight;
      return;
    }
    inner.innerHTML = '';
    var cid = getActiveConvId();
    (chatHistory[cid]||[]).forEach(function(msg){ appendMsgEl(msg, inner); });
    var body = qs('#chatBody');
    body.scrollTop = body.scrollHeight;
  }

  function appendMsgEl(msg, container) {
    if (!container) container = qs('#chatBodyInner') || qs('#chatBody');
    var row  = el('div','msg-row '+(msg.role==='user'?'msg-user':'msg-bot'));
    var av   = el('div','msg-avatar'); row.appendChild(av);
    var bub  = el('div','msg-bubble');

    if (msg.text) {
      var lines = msg.text.split('\n'), cur='';
      lines.forEach(function(line){
        if (line==='') { if(cur){ bub.appendChild(el('p','',cur)); cur=''; } }
        else cur += (cur?'\n':'')+line;
      });
      if (cur) bub.appendChild(el('p','',cur));
    }
    if (msg.code) bub.appendChild(buildCodeBlock(msg.code));
    if (msg.trace && msg.trace.length) bub.appendChild(buildTraceCard(msg.trace));
    row.appendChild(bub);
    container.appendChild(row);
  }

  function buildCodeBlock(code) {
    var wrap = el('div','code-block-wrap');
    var bar  = el('div','code-block-bar');
    bar.appendChild(el('span','',code.lang||'code'));
    var btn = el('button','code-copy-btn','复制'); btn.type='button';
    btn.addEventListener('click', function(){ copyCode(btn, code.content); });
    bar.appendChild(btn); wrap.appendChild(bar);
    wrap.appendChild(el('pre','code-content',code.content));
    return wrap;
  }

  function copyCode(btn, text) {
    if (!navigator.clipboard) { btn.textContent='不支持'; return; }
    navigator.clipboard.writeText(text).then(function(){
      btn.textContent='已复制'; btn.classList.add('copied');
      setTimeout(function(){ btn.textContent='复制'; btn.classList.remove('copied'); }, 1800);
    }).catch(function(){ btn.textContent='失败'; });
  }

  function buildTraceCard(trace) {
    var d = document.createElement('details'); d.className='trace-card';
    var sum = el('summary');
    sum.innerHTML = '<span class="trace-arrow">▶</span> 工具调用 · '+trace.length+' 步';
    d.appendChild(sum);
    var steps = el('div','trace-steps');
    trace.forEach(function(s){
      var step = el('div','trace-step '+(s.type||'result'));
      step.textContent = (s.type==='call'?'▸ 调用 ':'◂ 结果 ')+(s.name||'')+(s.content?' — '+s.content:'');
      steps.appendChild(step);
    });
    d.appendChild(steps); return d;
  }

  function simulateStream(text, onDone) {
    var inner = qs('#chatBodyInner') || qs('#chatBody');
    var body  = qs('#chatBody');
    var row = el('div','msg-row msg-bot');
    row.appendChild(el('div','msg-avatar'));
    var bub = el('div','msg-bubble stream-cursor');
    var tn  = document.createTextNode('');
    bub.appendChild(tn); row.appendChild(bub); inner.appendChild(row);
    body.scrollTop = body.scrollHeight;

    var i=0;
    function tick(){
      if(i<text.length){
        tn.textContent += text[i++];
        body.scrollTop = body.scrollHeight;
        setTimeout(tick, 20 + Math.random()*15);
      } else {
        bub.classList.remove('stream-cursor');
        if(onDone) onDone();
      }
    }
    setTimeout(tick, 150);
  }

  /* ─────────────────────────────────────────
     工具条 Zone 14–19
  ───────────────────────────────────────── */
  function buildToolbar() {
    // 权限
    var dp = qs('#dropPerm'); dp.innerHTML='';
    PERM_OPTIONS.forEach(function(opt){
      var li = el('li','drop-item'+(opt.id===selPerm?' selected':''));
      li.setAttribute('role','menuitem'); li.tabIndex=-1;
      li.appendChild(el('span','drop-check','✓'));
      li.appendChild(el('span','',opt.label+' — '+opt.desc));
      li.addEventListener('click', function(){
        selPerm=opt.id; qs('#permLabel').textContent=opt.label;
        closeAllDrops(); buildToolbar();
      });
      dp.appendChild(li);
    });
    // 模型
    var dm = qs('#dropModel'); dm.innerHTML='';
    MODEL_OPTIONS.forEach(function(opt){
      var li = el('li','drop-item'+(opt.id===selModel?' selected':''));
      li.setAttribute('role','menuitem'); li.tabIndex=-1;
      li.appendChild(el('span','drop-check','✓'));
      li.appendChild(el('span','',opt.label+' — '+opt.desc));
      li.addEventListener('click', function(){
        selModel=opt.id; qs('#modelLabel').textContent=opt.label;
        closeAllDrops(); buildToolbar();
      });
      dm.appendChild(li);
    });
    // 上下文
    var pct = Math.round(ctxFrac*100);
    qs('#ctxBar').style.width = pct+'%';
    var total = selModel==='opus55'?'200k':selModel==='haiku55'?'32k':'64k';
    qs('#ctxText').textContent = Math.round(ctxFrac*parseInt(total))+' / '+total;
  }

  function closeAllDrops() {
    document.querySelectorAll('.dropdown-menu.open').forEach(function(m){ m.classList.remove('open'); });
    document.querySelectorAll('[aria-expanded="true"].toolbar-btn').forEach(function(b){
      b.setAttribute('aria-expanded','false');
    });
  }

  function toggleDrop(btnId, menuId) {
    var btn=qs('#'+btnId), menu=qs('#'+menuId);
    var open = menu.classList.contains('open');
    closeAllDrops();
    if(!open){ menu.classList.add('open'); btn.setAttribute('aria-expanded','true'); }
  }

  /* ─────────────────────────────────────────
     Zone 20 右面板
  ───────────────────────────────────────── */
  function renderRightPanel() {
    var bot = BOTS.find(function(b){ return b.id===rpBotId; }) || BOTS[0];
    qs('#rpName').textContent = bot.name;
    var stEl = qs('#rpStatus'); stEl.innerHTML='';
    var sd = el('span','status-dot '+STATUS_META[bot.status].cls);
    sd.style.cssText='position:static;width:6px;height:6px;border:none';
    stEl.appendChild(sd);
    var stTxt = el('span');
    stTxt.style.color = STATUS_COLOR[bot.status];
    stTxt.textContent = STATUS_META[bot.status].text+' — '+bot.task;
    stEl.appendChild(stTxt);
    renderTaskList(bot.id);
  }

  function renderTaskList(botId) {
    var c = qs('#rpTaskList'); c.innerHTML='';
    var groups = [
      { key:'needs',   title:'需要你处理', needsAction:true  },
      { key:'coding',  title:'编码任务',   needsAction:false },
      { key:'testing', title:'测试 & QA',  needsAction:false },
    ];
    groups.forEach(function(g){
      var gt = tasks.filter(function(t){ return t.group===g.key && t.botId===botId; });
      if(!gt.length && g.key!=='needs') return;
      var needsCnt = g.key==='needs' ? gt.filter(function(t){ return !t.done; }).length : 0;

      var grp = el('div','task-group'+(groupCollapsed[g.key]?' collapsed':''));
      var hdr = el('div','task-group-header');
      hdr.setAttribute('role','button'); hdr.tabIndex=0;
      hdr.appendChild(el('span','group-arrow','▾'));
      hdr.appendChild(el('span','group-title',g.title));
      if(g.needsAction && needsCnt>0) hdr.appendChild(el('span','group-count',String(needsCnt)));
      else hdr.appendChild(el('span','group-count-normal',gt.length+'/'+gt.length));

      var itemsEl = el('div','task-items');
      gt.forEach(function(task){ itemsEl.appendChild(buildTaskItem(task,g.needsAction)); });
      grp.appendChild(hdr);
      grp.appendChild(itemsEl);
      c.appendChild(grp);

      // 量 scrollHeight 须在插入 DOM 后
      setMH(itemsEl, grp);

      hdr.addEventListener('click', function(){
        groupCollapsed[g.key] = !groupCollapsed[g.key];
        grp.classList.toggle('collapsed');
        setMH(itemsEl, grp);
      });
      hdr.addEventListener('keydown', function(e){ if(e.key==='Enter') hdr.click(); });
    });
  }

  function setMH(itemsEl, grp) {
    itemsEl.style.maxHeight = grp.classList.contains('collapsed') ? '0' : itemsEl.scrollHeight+'px';
  }

  function buildTaskItem(task, needsAction) {
    var item = el('div','task-item'+(task.done?' done':''));
    var chk  = el('div','task-check', task.done?'✓':'');
    chk.setAttribute('role','checkbox'); chk.setAttribute('aria-checked', task.done?'true':'false');
    chk.tabIndex=0;
    chk.addEventListener('click', function(){
      task.done=!task.done;
      ctxFrac = Math.min(1, ctxFrac+(task.done?.03:-.03));
      renderRightPanel(); buildToolbar();
    });
    chk.addEventListener('keydown', function(e){ if(e.key==='Enter') chk.click(); });
    item.appendChild(chk);

    var wrap = el('div','');
    wrap.style.cssText='flex:1;min-width:0;overflow:hidden';
    wrap.appendChild(el('div','task-name',task.name));
    if(needsAction && !task.done){
      var ab = el('button','needs-action-btn','确认处理'); ab.type='button';
      ab.addEventListener('click', function(){ task.done=true; renderRightPanel(); });
      wrap.appendChild(ab);
    }
    item.appendChild(wrap);

    var badge = el('span','task-status-badge');
    if(task.done){ badge.className='task-status-badge badge-done'; badge.textContent='完成'; }
    else if(needsAction){ badge.className='task-status-badge badge-need'; badge.textContent='待处理'; }
    else { badge.className='task-status-badge badge-ongoing'; badge.textContent='进行中'; }
    item.appendChild(badge);
    return item;
  }

  /* ─────────────────────────────────────────
     团队地图页
  ───────────────────────────────────────── */
  function buildMapPage() {
    var canvas = qs('#mapCanvas'); canvas.innerHTML='';
    var depts = {};
    BOTS.forEach(function(b){ (depts[b.dept]||(depts[b.dept]=[])).push(b); });
    Object.keys(depts).forEach(function(dept){
      var card = el('div','dept-card');
      card.appendChild(el('div','dept-title',dept));
      depts[dept].forEach(function(bot){
        var mc = el('div','member-card');
        var av = el('div','member-avatar');
        av.appendChild(dotEl(bot.status));
        mc.appendChild(av);
        var info = el('div','member-info');
        info.appendChild(el('div','member-name',bot.name));
        info.appendChild(el('div','member-sign',bot.sign));
        mc.appendChild(info);
        mc.appendChild(el('span','member-model',bot.model));
        card.appendChild(mc);
      });
      canvas.appendChild(card);
    });
  }

  /* ─────────────────────────────────────────
     发送消息
  ───────────────────────────────────────── */
  function bindSend() {
    var input   = qs('#msgInput');
    var sendBtn = qs('#sendBtn');

    function doSend(){
      var text = input.value.trim(); if(!text) return;
      input.value=''; input.style.height=''; sendBtn.disabled=true;
      var cid = getActiveConvId();
      if(!chatHistory[cid]) chatHistory[cid]=[];
      chatHistory[cid].push({ role:'user', text:text });
      var inner = qs('#chatBodyInner') || qs('#chatBody');
      var body  = qs('#chatBody');
      var row  = el('div','msg-row msg-user');
      row.appendChild(el('div','msg-avatar'));
      var bub = el('div','msg-bubble'); bub.appendChild(el('p','',text));
      row.appendChild(bub); inner.appendChild(row);
      body.scrollTop = body.scrollHeight;
      ctxFrac = Math.min(0.98, ctxFrac+.04); buildToolbar();

      var reply = BOT_REPLIES[Math.floor(Math.random()*BOT_REPLIES.length)];
      setTimeout(function(){
        simulateStream(reply, function(){
          chatHistory[cid].push({ role:'bot', text:reply });
          ctxFrac = Math.min(0.98, ctxFrac+.06); buildToolbar();
          sendBtn.disabled=false; input.focus();
        });
      }, 280);
    }

    sendBtn.addEventListener('click', doSend);
    input.addEventListener('keydown', function(e){
      if(e.key==='Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); doSend(); }
    });
    input.addEventListener('input', function(){
      input.style.height='auto';
      input.style.height = Math.min(input.scrollHeight,130)+'px';
    });
  }

  /* ─────────────────────────────────────────
     右侧 tab
  ───────────────────────────────────────── */
  function bindRpTabs() {
    document.querySelectorAll('.rp-tab').forEach(function(btn){
      btn.addEventListener('click', function(){
        document.querySelectorAll('.rp-tab').forEach(function(b){ b.classList.remove('active'); });
        btn.classList.add('active');
      });
    });
  }

  /* ─────────────────────────────────────────
     全局关闭下拉
  ───────────────────────────────────────── */
  function bindGlobal() {
    document.addEventListener('click', function(e){
      if(!e.target.closest('.dropdown-wrap')) closeAllDrops();
    });
    document.addEventListener('keydown', function(e){
      if(e.key==='Escape') closeAllDrops();
    });
  }

  /* ─────────────────────────────────────────
     聊天区整体刷新
  ───────────────────────────────────────── */
  function renderChat() {
    buildBotStrip();
    buildBotCards();
    buildConvList();
    buildTabBar();
    renderBotCapsule();
    renderChatBody();
    renderRightPanel();
    buildToolbar();
  }

  /* ─────────────────────────────────────────
     初始化
  ───────────────────────────────────────── */
  function init() {
    initRail();
    initDrag();
    bindIconNav();
    renderChat();
    buildMapPage();

    qs('#tabAdd').addEventListener('click', addTab);
    qs('#btnAttach').addEventListener('click', function(){
      alert('附加文件（第三阶段联通后端后启用）');
    });
    qs('#btnPerm').addEventListener('click', function(e){
      e.stopPropagation(); toggleDrop('btnPerm','dropPerm');
    });
    qs('#btnModel').addEventListener('click', function(e){
      e.stopPropagation(); toggleDrop('btnModel','dropModel');
    });
    bindRpTabs();
    bindSend();
    bindGlobal();
    qs('#msgInput').focus();
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else { init(); }
})();
