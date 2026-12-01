// app/web/app.js
// =====================================================
// 最小聊天前端：只做四件事
//   1. 在浏览器本地保存并复用 session_id（刷新/重开同一会话）
//   2. 用 fetch + ReadableStream 读取 /chat/stream 的 SSE，边收边显示
//   3. 把工具轨迹、资料来源渲染出来
//   4. 网络/服务出错时保留已显示的文字，给出可读提示，页面还能继续用
//
// 安全约定：所有模型返回的内容一律用 textContent 写入 DOM，不用 innerHTML。
// 模型输出里可能带 <script> 或 Markdown/HTML 片段，一旦当 HTML 插入就可能是 XSS。
// 界面上需要的"结构"（气泡、轨迹、来源标签）都是我们自己建的元素。
// =====================================================

(function () {
  "use strict";

  var STORAGE_KEY = "skybot.session_id";
  var messagesEl = document.getElementById("messages");
  var formEl = document.getElementById("composer");
  var inputEl = document.getElementById("question");
  var sendEl = document.getElementById("send");
  var sessionEl = document.getElementById("session-id");
  var newSessionEl = document.getElementById("new-session");
  var modelEl = document.getElementById("model");

  var sessionId = loadSessionId();
  sessionEl.textContent = sessionId;
  sessionEl.title = sessionId;

  // ---------- 模型选择 ----------
  // 可用模型由服务端 GET /models 决定（客户端不能自己编一个）；
  // 选择保存在 localStorage，刷新后还用它，同一会话可以随时换模型继续聊。

  var MODEL_KEY = "skybot.model_id";

  function loadModels() {
    fetch("/models")
      .then(function (res) {
        if (!res.ok) throw new Error("GET /models 返回 " + res.status);
        return res.json();
      })
      .then(function (data) {
        var list = Array.isArray(data.models) ? data.models : [];
        modelEl.textContent = "";
        list.forEach(function (item) {
          var option = document.createElement("option");
          option.value = item.id;
          option.textContent = item.label || item.id;
          modelEl.appendChild(option);
        });
        var saved = null;
        try {
          saved = window.localStorage.getItem(MODEL_KEY);
        } catch (e) {
          /* 忽略 */
        }
        // 保存的选择可能已经不在列表里（服务端改了配置），那就退回默认档
        var exists = list.some(function (item) {
          return item.id === saved;
        });
        modelEl.value = exists ? saved : data.default || (list[0] && list[0].id) || "";
        modelEl.dataset.default = data.default || "";
      })
      .catch(function () {
        // 拿不到列表也不阻塞聊天：保留一个"默认模型"选项，请求里不带 model_id
        modelEl.textContent = "";
        var option = document.createElement("option");
        option.value = "";
        option.textContent = "默认模型";
        modelEl.appendChild(option);
      });
  }

  modelEl.addEventListener("change", function () {
    try {
      window.localStorage.setItem(MODEL_KEY, modelEl.value);
    } catch (e) {
      /* 忽略 */
    }
  });

  loadModels();

  // ---------- session_id：浏览器本地复用 ----------

  function createSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    // 老浏览器兜底：时间戳 + 随机数，够用就行（不是安全标识，只是会话键）
    return "s-" + Date.now().toString(36) + "-" + Math.random().toString(16).slice(2, 10);
  }

  function loadSessionId() {
    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) return saved;
    } catch (e) {
      // 隐私模式下 localStorage 可能不可用，降级为内存里的临时 ID
    }
    var created = createSessionId();
    try {
      window.localStorage.setItem(STORAGE_KEY, created);
    } catch (e) {
      /* 存不了也不影响本次会话 */
    }
    return created;
  }

  function resetSession() {
    var created = createSessionId();
    sessionId = created;
    sessionEl.textContent = created;
    sessionEl.title = created;
    try {
      window.localStorage.setItem(STORAGE_KEY, created);
    } catch (e) {
      /* 忽略 */
    }
    // 只清界面，不动服务端已有的会话文件
    messagesEl.textContent = "";
    addHint("已切换到新会话，之前的对话仍保存在服务端。");
    inputEl.focus();
  }

  // ---------- DOM 小工具 ----------

  function addHint(text) {
    var p = document.createElement("p");
    p.className = "hint";
    p.textContent = text;
    messagesEl.appendChild(p);
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addMessage(role, text) {
    var wrap = document.createElement("div");
    wrap.className = "msg " + role;

    var bubble = document.createElement("div");
    bubble.className = "bubble";
    // textContent：纯文本安全显示，换行靠 CSS 的 pre-wrap 保留
    bubble.textContent = text;

    wrap.appendChild(bubble);
    messagesEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
  }

  function setBusy(busy) {
    sendEl.disabled = busy;
    inputEl.disabled = busy;
    sendEl.textContent = busy ? "思考中…" : "发送";
  }

  // ---------- 渲染 Trace 与来源 ----------

  // 从工具结果文本里抠出"来源：xxx/yyy.md"的相对路径，去重后展示成标签。
  // 这样"资料来源"不依赖模型是否在回答里写了引用，只要工具返回过就可见。
  function collectSources(trace) {
    var found = [];
    var seen = {};
    trace.forEach(function (item) {
      if (!item || !item.content) return;
      var pattern = /来源：\s*([^\s·、,，)]+)/g;
      var match;
      while ((match = pattern.exec(item.content)) !== null) {
        var path = match[1];
        if (!seen[path]) {
          seen[path] = true;
          found.push(path);
        }
      }
    });
    return found;
  }

  function renderTrace(trace) {
    var details = document.createElement("details");
    details.className = "trace";

    var summary = document.createElement("summary");
    summary.textContent = "工具轨迹（" + trace.length + " 条）";
    details.appendChild(summary);

    trace.forEach(function (item) {
      var step = document.createElement("div");
      step.className =
        "step " + (item.type === "tool_call" ? "call" : item.type === "error" ? "error" : "result");

      var title = document.createElement("div");
      title.className = "step-title";
      if (item.type === "tool_call") title.textContent = "调用 " + (item.name || "工具");
      else if (item.type === "tool_result") title.textContent = "结果 " + (item.name || "工具");
      else title.textContent = "错误 " + (item.name || "");
      step.appendChild(title);

      var body =
        item.type === "tool_call"
          ? safeJson(item.args)
          : item.type === "error"
            ? item.message || "（无错误信息）"
            : item.content || "";

      if (body) {
        var pre = document.createElement("pre");
        pre.textContent = body; // 纯文本
        step.appendChild(pre);
      }
      details.appendChild(step);
    });

    return details;
  }

  function safeJson(value) {
    if (value === undefined || value === null) return "";
    try {
      return JSON.stringify(value, null, 2);
    } catch (e) {
      return String(value);
    }
  }

  // 增量刷新"来源 + 轨迹"：每次收到 trace 事件就整体重画这一小块，
  // 元素很少，重画比做差量更新简单，也不会出现状态残留。
  function renderExtras(wrap, trace) {
    var oldSources = wrap.querySelector(".sources");
    if (oldSources) oldSources.remove();
    var oldTrace = wrap.querySelector("details.trace");
    if (oldTrace) oldTrace.remove();

    var sources = collectSources(trace);
    if (sources.length) {
      var box = document.createElement("div");
      box.className = "sources";
      sources.forEach(function (path) {
        var chip = document.createElement("span");
        chip.className = "source";
        chip.textContent = path;
        chip.title = "资料库相对路径";
        box.appendChild(chip);
      });
      wrap.appendChild(box);
    }

    if (trace.length) wrap.appendChild(renderTrace(trace));
    scrollToBottom();
  }

  // ---------- SSE 解析 ----------
  //
  // 一帧的格式（多个事件可能挤在一个网络块里，也可能一个事件被切成好几块）：
  //   event: delta
  //   data: {"type":"delta","text":"你"}
  //
  // 所以必须：先把字节流解码成文本（TextDecoder 处理被切开的 UTF-8 字符），
  // 再按空行切帧，最后解析 event/data 两行。

  function takeFrame(buffer) {
    var match = /\r?\n\r?\n/.exec(buffer);
    if (!match) return null;
    return {
      frame: buffer.slice(0, match.index),
      rest: buffer.slice(match.index + match[0].length),
    };
  }

  function parseFrame(raw) {
    var eventName = "message";
    var dataLines = [];
    raw.split("\n").forEach(function (line) {
      if (line.indexOf("event:") === 0) eventName = line.slice(6).trim();
      else if (line.indexOf("data:") === 0) dataLines.push(line.slice(5).replace(/^ /, ""));
    });
    var payload = null;
    if (dataLines.length) {
      try {
        payload = JSON.parse(dataLines.join("\n"));
      } catch (e) {
        payload = null; // 半帧/坏帧：忽略，不影响后面的帧
      }
    }
    return { event: eventName, payload: payload };
  }

  // ---------- 发送（流式） ----------

  function send(question) {
    addMessage("user", question);

    var wrap = addMessage("assistant", "思考中…");
    var bubble = wrap.querySelector(".bubble");
    bubble.classList.add("pending");

    var answerText = "";
    var trace = [];
    var gotText = false;
    var finished = false;

    setBusy(true);

    // 带上本轮选择的模型；没选（空串）就不传，让服务端用默认档
    var payload = { question: question, session_id: sessionId };
    if (modelEl.value) payload.model_id = modelEl.value;

    fetch("/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        if (!res.ok) {
          return res.text().then(function (raw) {
            throw new Error("服务返回 " + res.status + (raw ? "：" + raw.slice(0, 200) : ""));
          });
        }
        if (!res.body) throw new Error("当前浏览器不支持流式读取");
        return consume(res.body);
      })
      .catch(function (err) {
        // 已经显示的文字要保留；只有完全没内容时才把气泡变成错误气泡
        var message = "请求失败：" + (err && err.message ? err.message : String(err));
        if (gotText) {
          addMeta(wrap, message + "（已显示的内容保留，可以直接重试）");
        } else {
          bubble.classList.remove("pending");
          bubble.textContent = message;
          bubble.classList.add("error-bubble");
          addMeta(wrap, "请求没有完成，修改问题或直接重试都可以。");
        }
      })
      .finally(function () {
        setBusy(false);
        inputEl.focus();
      });

    function consume(body) {
      var reader = body.getReader();
      var decoder = new TextDecoder("utf-8");
      var buffer = "";

      function pump() {
        return reader.read().then(function (result) {
          if (result.done) {
            buffer += decoder.decode();
            // 流结束时可能还剩一帧没有以空行收尾，尽量处理掉
            var tail = buffer.trim();
            if (tail) handleFrame(parseFrame(tail));
            finishStream();
            return;
          }

          buffer += decoder.decode(result.value, { stream: true });
          var taken;
          while ((taken = takeFrame(buffer)) !== null) {
            buffer = taken.rest;
            handleFrame(parseFrame(taken.frame));
          }
          return pump();
        });
      }

      return pump();
    }

    function handleFrame(parsed) {
      var payload = parsed.payload;
      if (!payload) return;

      if (parsed.event === "delta") {
        if (!payload.text) return;
        if (!gotText) {
          gotText = true;
          bubble.classList.remove("pending");
          bubble.textContent = "";
        }
        answerText += payload.text;
        bubble.textContent = answerText; // 追加，不是替换
        scrollToBottom();
        return;
      }

      if (parsed.event === "trace" && payload.item) {
        trace.push(payload.item);
        renderExtras(wrap, trace);
        return;
      }

      if (parsed.event === "done") {
        finished = true;
        if (payload.answer && !gotText) {
          gotText = true;
          bubble.classList.remove("pending");
          bubble.textContent = payload.answer;
          answerText = payload.answer;
        }
        if (Array.isArray(payload.trace) && payload.trace.length) {
          trace = payload.trace;
        }
        renderExtras(wrap, trace);
        addMeta(wrap, "完成");
        return;
      }

      if (parsed.event === "error") {
        finished = true;
        addMeta(wrap, payload.message || "生成中断，可以直接重试。");
      }
    }

    function finishStream() {
      if (!finished && !gotText) {
        bubble.classList.remove("pending");
        bubble.textContent = "连接提前结束，没有收到内容。可以直接重试。";
        bubble.classList.add("error-bubble");
      } else if (!finished) {
        addMeta(wrap, "连接提前结束，已显示的内容保留。");
      }
      bubble.classList.remove("pending");
    }
  }

  function addMeta(wrap, text) {
    var meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = text;
    wrap.appendChild(meta);
    scrollToBottom();
  }

  // ---------- 输入框事件 ----------

  formEl.addEventListener("submit", function (event) {
    event.preventDefault();
    var question = inputEl.value.trim();
    if (!question) return;
    inputEl.value = "";
    inputEl.style.height = ""; // 收缩回单行高度，避免发完后仍占着大块空白
    send(question);
  });

  // 输入框随内容长高（上限由 CSS 的 max-height 控制），长问题不必在小框里挤着看
  function autoGrow() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + "px";
  }
  inputEl.addEventListener("input", autoGrow);

  // Enter 发送、Shift+Enter 换行：输入法组合中（中文拼音候选）不误发
  inputEl.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      formEl.requestSubmit
        ? formEl.requestSubmit()
        : formEl.dispatchEvent(new Event("submit", { cancelable: true }));
    }
  });

  newSessionEl.addEventListener("click", resetSession);

  inputEl.focus();
})();
