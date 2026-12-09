/* 東坡穿越記・黃州一〇八二 —— 主程式（純前端，無後端、無 AI） */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const LS_KEY = "dongpo1082_v1";

  /* ---------- 工具 ---------- */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function todayKey() {
    const d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }

  /* ---------- 存檔 ---------- */
  function defaultState() {
    return {
      node: null, logStart: 0, snap: null, lastEnding: null,
      bond: 0, joy: 0, flags: {}, log: [],
      seals: {}, endings: {}, kitchen: false, kitchenSeen: false, seenGuide: false,
      chatCount: 0, spoilers: [], speed: 1,
      kBest: null, qBest: null, fortuneDay: null, fortuneIdx: null,
      // V2
      people: {}, visited: {}, reached: {}, qRight: {}, qWrong: {}
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) return migrate(Object.assign(defaultState(), JSON.parse(raw)));
    } catch (e) { /* 無痕模式等情況 */ }
    return defaultState();
  }
  // V1 存檔升級：依已取得的印章、結局與目前段落，補上「已讀到的章節」，讓地圖地點正確開放
  function migrate(st) {
    const bySeal = { meet: "ch1", farmer: "ch2", rain: "ch4", chibi: "ch5", nightknock: "ch6", crane: "ch7" };
    Object.keys(bySeal).forEach((k) => { if (st.seals[k]) st.reached[bySeal[k]] = true; });
    if (Object.keys(st.endings).length) st.reached.END = true;
    const n = st.node && SCRIPT[st.node];
    if (n && n.ch) st.reached[n.ch] = true;
    const order = ["ch1", "ch2", "ch3", "ch4", "ch5", "ch6", "ch7"];
    const last = Math.max(-1, ...order.map((c, i) => (st.reached[c] ? i : -1)));
    for (let i = 0; i < last; i++) st.reached[order[i]] = true;
    return st;
  }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) { /* 忽略 */ }
  }
  let S = load();

  /* ---------- Toast / Modal ---------- */
  // 提示訊息排隊依序顯示，避免同時獲得印章、人物時互相蓋掉
  const toastQueue = [];
  let toastBusy = false;
  function toast(msg) {
    if (toastQueue.length > 4) toastQueue.shift();
    toastQueue.push(msg);
    if (!toastBusy) nextToast();
  }
  function nextToast() {
    const t = $("#toast");
    const msg = toastQueue.shift();
    if (msg == null) { toastBusy = false; return; }
    toastBusy = true;
    t.textContent = msg;
    t.classList.add("show");
    setTimeout(() => {
      t.classList.remove("show");
      setTimeout(nextToast, 250);
    }, toastQueue.length ? 1600 : 2400);
  }
  // 彈窗：任何關閉方式（按鈕、背景、Esc、開新彈窗）都一定會 resolve，不留下等待狀態
  let modalResolve = null;
  function closeModal(v) {
    $("#modal").hidden = true;
    const r = modalResolve;
    modalResolve = null;
    if (r) r(v);
  }
  function modal(title, bodyNodes, buttons) {
    if (modalResolve) closeModal(null);
    return new Promise((resolve) => {
      modalResolve = resolve;
      const m = $("#modal"), c = $("#modalCard");
      c.innerHTML = "";
      c.appendChild(el("h3", null, title));
      (Array.isArray(bodyNodes) ? bodyNodes : [bodyNodes]).forEach((n) =>
        c.appendChild(typeof n === "string" ? el("p", null, n) : n));
      const row = el("div", "row");
      buttons.forEach((b) => {
        const btn = el("button", "btn " + (b.cls || "ghost"), b.t);
        btn.type = "button";
        btn.onclick = () => closeModal(b.v);
        row.appendChild(btn);
      });
      c.appendChild(row);
      m.hidden = false;
    });
  }
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(null); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modalResolve) closeModal(null); });

  /* ---------- 印章 ---------- */
  function grantSeal(id) {
    if (S.seals[id]) return;
    S.seals[id] = true;
    save();
    const s = SEALS.find((x) => x.id === id);
    if (s) toast("🔴 獲得印章「" + s.name + "」");
    renderBag();
  }

  /* ---------- 人物誌 ---------- */
  function meet(ids) {
    [].concat(ids || []).forEach((id) => {
      if (S.people[id]) return;
      const p = PEOPLE.find((x) => x.id === id);
      if (!p) return;
      S.people[id] = true;
      save();
      toast("📜 人物誌新增：" + p.name);
      document.querySelector('[data-tab="bag"]').classList.add("dot");
    });
    if (PEOPLE.every((p) => S.people[p.id])) grantSeal("people");
  }

  /* =========================================================
     對話引擎
     ========================================================= */
  const logEl = $("#log");
  const choicesEl = $("#choices");
  let playToken = 0;
  let skipWait = null;

  function scrollDown() {
    const go = () => {
      const last = logEl.lastElementChild;
      // 最新訊息比對話區還高時，捲到它的開頭，讓玩家從第一個字讀起
      if (last && last.offsetHeight > logEl.clientHeight - 12) logEl.scrollTop = last.offsetTop - 8;
      else logEl.scrollTop = logEl.scrollHeight;
    };
    go();
    // 版面在下一格才定案（例如鍵盤彈出、選項出現），再捲一次確保最新訊息可見
    requestAnimationFrame(go);
  }

  function renderMsg(m) {
    let node;
    if (m.w === "su") {
      node = el("div", "msg su");
      node.appendChild(el("span", "avatar", "軾"));
      const b = el("div", "bubble");
      if (m.kw) b.appendChild(el("span", "tag kw", "關鍵字應答"));
      const tagCls = m.tag === "史" ? "shi" : "chuang";
      b.appendChild(el("span", "tag " + tagCls, m.tag || "創"));
      b.appendChild(document.createTextNode(m.t));
      if (m.src) {
        b.classList.add("has-src");
        b.appendChild(el("span", "src", "出處／說明：" + m.src));
        b.title = "點一下看出處";
        b.addEventListener("click", (e) => { e.stopPropagation(); b.classList.toggle("open"); });
      }
      node.appendChild(b);
    } else if (m.w === "me") {
      node = el("div", "msg me");
      node.appendChild(el("div", "bubble", m.t));
    } else if (m.w === "nar") {
      node = el("div", "msg nar", m.t);
    } else if (m.w === "title") {
      node = el("div", "msg title");
      node.appendChild(el("span", null, m.t));
    } else if (m.w === "sys") {
      node = el("div", "msg sys");
      node.appendChild(el("span", null, m.t));
    } else if (m.w === "note") {
      node = el("div", "msg note");
      const c = el("div", "notecard");
      c.appendChild(el("span", "tag note", "箋"));
      c.appendChild(el("b", null, "史實小箋　"));
      c.appendChild(document.createTextNode(m.t));
      if (m.src) c.appendChild(el("span", "src", "出處：" + m.src));
      node.appendChild(c);
    }
    return node;
  }

  function addMsg(m, record) {
    const n = renderMsg(m);
    if (n) logEl.appendChild(n);
    if (record) { S.log.push(m); save(); }
    scrollDown();
    // 不在對話分頁時收到東坡的話，在「對話」分頁加紅點
    if (m.w === "su" && !$("#tab-chat").classList.contains("active")) {
      document.querySelector('[data-tab="chat"]').classList.add("dot");
    }
  }

  function delayFor(m) {
    if (S.speed === 0) return 0;
    const len = (m.t || "").length;
    const base = m.w === "title" ? 500 : Math.min(1700, 380 + len * 22);
    return base * S.speed;
  }

  let typingEl = null;
  function showTyping(isSu) {
    hideTyping();
    typingEl = el("div", "typing");
    if (isSu) typingEl.appendChild(el("span", null, "蘇軾正在研墨"));
    const d = el("span", "dots");
    d.append(el("span"), el("span"), el("span"));
    typingEl.appendChild(d);
    logEl.appendChild(typingEl);
    scrollDown();
  }
  function hideTyping() { if (typingEl) { typingEl.remove(); typingEl = null; } }

  function wait(ms) {
    return new Promise((r) => {
      const t = setTimeout(() => { skipWait = null; r(); }, ms);
      skipWait = () => { clearTimeout(t); skipWait = null; r(); };
    });
  }
  // 點對話區可跳過等待
  logEl.addEventListener("click", () => { if (skipWait) skipWait(); });

  // 「問問東坡」正在回答時，主線劇情先等一下，避免問答被劇情訊息插隊
  async function waitAsks() {
    while (askPending > 0) await askChain;
    // 東坡剛回答完時，留一點閱讀時間再繼續主線，避免回覆立刻被劇情訊息擠出畫面
    let left = readUntil - Date.now();
    while (left > 0) {
      await new Promise((r) => setTimeout(r, left));
      if (askPending > 0) { await waitAsks(); return; }
      left = readUntil - Date.now();
    }
  }

  async function play(list, token) {
    for (const m of list) {
      await waitAsks();
      if (token !== playToken) return false;
      const d = delayFor(m);
      if (d > 0) {
        showTyping(m.w === "su");
        await wait(d);
        hideTyping();
      }
      await waitAsks();
      if (token !== playToken) return false;
      addMsg(m, true);
    }
    return true;
  }

  function setChapter(ch) {
    $("#chapterLabel").textContent = CHAPTERS[ch] || ch || "序章";
  }
  function setNight(on) { document.body.classList.toggle("night", !!on); }

  function updateMeters(bump) {
    $("#mBond").textContent = S.bond;
    $("#mJoy").textContent = S.joy;
    if (bump) {
      bump.forEach((id) => {
        const m = $(id).parentElement;
        m.classList.remove("bump"); void m.offsetWidth; m.classList.add("bump");
      });
    }
  }

  async function runNode(id) {
    const token = ++playToken;
    choicesEl.innerHTML = "";
    if (id === "END") return finishStory(token);
    const n = SCRIPT[id];
    S.node = id;
    if (n.ch) S.reached[n.ch] = true;
    S.logStart = S.log.length;
    S.snap = { bond: S.bond, joy: S.joy, flags: Object.assign({}, S.flags) };
    save();
    setChapter(n.ch);
    setNight(n.night);
    const ok = await play(n.msgs, token);
    if (!ok) return;
    if (n.unlock === "kitchen") unlockKitchen();
    if (n.seal) grantSeal(n.seal);
    if (n.meet) meet(n.meet);
    if (n.choices) showChoices(n, token);
    else if (n.next) runNode(n.next);
  }

  function showChoices(n, token) {
    choicesEl.innerHTML = "";
    if (n.quiz) choicesEl.appendChild(el("div", "label", "✦ 接詞挑戰：選出東坡的下一句 ✦"));
    const list = n.quiz ? shuffle(n.choices) : n.choices;
    let used = false; // 防止快速連點兩個選項造成劇情分岔
    list.forEach((c) => {
      const b = el("button", "choice", c.t);
      b.type = "button";
      b.onclick = () => { if (used) return; used = true; choose(c, token); };
      choicesEl.appendChild(b);
    });
    scrollDown();
  }

  async function choose(c, token) {
    if (token !== playToken) return;
    choicesEl.innerHTML = "";
    hideGuide();
    await waitAsks();
    if (token !== playToken) return;
    addMsg({ w: "me", t: c.t }, true);
    const bumps = [];
    const parts = [];
    if (c.bond) { S.bond += c.bond; bumps.push("#mBond"); parts.push("知己 " + (c.bond > 0 ? "+" : "") + c.bond); }
    if (c.joy) { S.joy += c.joy; bumps.push("#mJoy"); parts.push("樂觀 " + (c.joy > 0 ? "+" : "") + c.joy); }
    updateMeters(bumps);
    if (parts.length) toast(parts.join("　"));
    if (c.flag) {
      S.flags[c.flag] = true;
      if (c.flag === "umbrella") grantSeal("umbrella");
      if (c.flag === "poem") grantSeal("poem");
    }
    save();
    if (c.reply) {
      const ok = await play(c.reply, token);
      if (!ok) return;
    }
    runNode(c.next);
  }

  async function finishStory(token) {
    const end = ENDINGS.find((e) => e.test(S));
    const ok = await play(end.msgs, token);
    if (!ok) return;
    S.node = "END";
    S.lastEnding = end.id;
    const isNew = !S.endings[end.id];
    S.endings[end.id] = true;
    S.reached.END = true;
    save();
    renderEndingCard(end, isNew);
    if (ENDINGS.every((e) => S.endings[e.id])) grantSeal("allend");
    renderBag();
  }

  function renderEndingCard(end, isNew) {
    const card = el("div", "ending-card");
    card.appendChild(el("div", "big-icon", end.icon));
    card.appendChild(el("div", "muted", isNew ? "✦ 新結局解鎖 ✦" : "結局"));
    card.appendChild(el("h4", null, end.name));
    card.appendChild(el("p", null, end.desc));
    card.appendChild(el("p", "stats", "知己值 " + S.bond + "　樂觀值 " + S.joy));
    const got = ENDINGS.filter((e) => S.endings[e.id]).length;
    card.appendChild(el("p", "stats", "已解鎖結局 " + got + " / " + ENDINGS.length));
    const missing = ENDINGS.find((e) => !S.endings[e.id]);
    if (missing) card.appendChild(el("p", "stats", "提示：還有結局等你發現——" + missing.hint));
    const row = el("div", "row");
    const again = el("button", "btn primary", "再穿越一次");
    again.onclick = () => restartStory(false);
    const bag = el("button", "btn ghost", "看看行囊");
    bag.onclick = () => switchTab("bag");
    row.append(again, bag);
    card.appendChild(row);
    logEl.appendChild(card);
    scrollDown();
  }

  function restoreLog() {
    logEl.innerHTML = "";
    S.log.forEach((m) => { const n = renderMsg(m); if (n) logEl.appendChild(n); });
    scrollDown();
  }

  function continueStory() {
    showMain();
    if (S.node === "END") {
      restoreLog();
      const end = ENDINGS.find((e) => e.id === S.lastEnding) || ENDINGS[ENDINGS.length - 1];
      setChapter("fin");
      renderEndingCard(end, false);
      return;
    }
    // 回到該段落開頭重播，數值還原到該段落開始時（「問問東坡」的問答保留）
    S.log = S.log.filter((m, i) => i < S.logStart || m.free);
    if (S.snap) { S.bond = S.snap.bond; S.joy = S.snap.joy; S.flags = Object.assign({}, S.snap.flags); }
    restoreLog();
    updateMeters();
    runNode(S.node);
  }

  async function restartStory(ask) {
    if (ask) {
      const ok = await modal("重新穿越？", "目前的劇情進度與知己值會歸零，但已收集的結局、印章與成績都會保留。",
        [{ t: "取消", v: false }, { t: "重新穿越", v: true, cls: "primary" }]);
      if (!ok) return;
    }
    playToken++;
    cancelAsks();
    hideTyping();
    S.node = null; S.bond = 0; S.joy = 0; S.flags = {}; S.log = []; S.lastEnding = null;
    save();
    logEl.innerHTML = "";
    choicesEl.innerHTML = "";
    updateMeters();
    showMain();
    switchTab("chat");
    runNode("start");
  }

  /* ---------- 自由提問（關鍵字比對） ---------- */
  function findKeyword(text) {
    const lower = text.toLowerCase();
    let best = null, bestLen = 0;
    KEYWORDS.forEach((entry) => {
      entry.k.forEach((w) => {
        const lw = w.toLowerCase();
        // 英文關鍵字需完整單字比對，避免「this」誤中「hi」
        const hit = /^[a-z]+$/.test(lw)
          ? new RegExp("(^|[^a-z])" + lw + "([^a-z]|$)").test(lower)
          : lower.includes(lw);
        if (hit && lw.length > bestLen) { best = entry; bestLen = lw.length; }
      });
    });
    return best;
  }

  /* 問答佇列：每次提問依序處理（玩家訊息 → 研墨動畫 → 東坡回覆），
     連續快速發問也不會錯亂、重複或被吞掉；重新開始時作廢未完成的回覆。 */
  let askChain = Promise.resolve();
  let askPending = 0;
  let askGen = 0;
  let askTypingEl = null;
  let lastFallback = -1;
  let readUntil = 0; // 主線劇情在此時間之前先暫停，讓玩家讀完東坡的回覆

  function showAskTyping() {
    hideAskTyping();
    hideTyping(); // 劇情的研墨提示先收起，畫面上只留一個
    askTypingEl = el("div", "typing");
    askTypingEl.appendChild(el("span", null, "蘇軾正在研墨"));
    const d = el("span", "dots");
    d.append(el("span"), el("span"), el("span"));
    askTypingEl.appendChild(d);
    logEl.appendChild(askTypingEl);
    scrollDown();
  }
  function hideAskTyping() { if (askTypingEl) { askTypingEl.remove(); askTypingEl = null; } }
  function cancelAsks() { askGen++; readUntil = 0; hideAskTyping(); }

  function replyFor(text) {
    const hit = findKeyword(text);
    if (hit) {
      if (hit.spoiler) {
        const key = hit.k[0];
        if (!S.spoilers.includes(key)) S.spoilers.push(key);
        if (S.spoilers.length >= 3) grantSeal("spoiler");
      }
      if (hit.meet) meet(hit.meet);
      return { w: "su", t: pick(hit.r), tag: hit.tag, src: hit.src, kw: true, free: true };
    }
    // 備援回答輪流出現，避免連續兩次一模一樣
    let i = Math.floor(Math.random() * FALLBACK.length);
    if (FALLBACK.length > 1 && i === lastFallback) i = (i + 1) % FALLBACK.length;
    lastFallback = i;
    return { w: "su", t: FALLBACK[i], tag: "創", kw: true, free: true,
      src: "沒有對應的關鍵字，這是預寫的備援回答" };
  }

  async function handleAsk(text, gen) {
    if (gen !== askGen) return;
    // 連續發問時，先讓上一則回覆停留一下再換下一題，避免剛出現就被擠出畫面
    const wait = readUntil - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 2500)));
    if (gen !== askGen) return;
    addMsg({ w: "me", t: text, free: true }, true);
    S.chatCount++;
    const m = replyFor(text);
    save();
    if (S.chatCount >= 10) grantSeal("chatter");
    showAskTyping();
    await new Promise((r) => setTimeout(r, S.speed === 0 ? 120 : 600));
    hideAskTyping();
    if (gen !== askGen) return;
    addMsg(m, true);
    readUntil = Date.now() + Math.min(4000, 1200 + m.t.length * 30) * S.speed;
  }

  function ask(text) {
    text = String(text || "").trim();
    if (!text) return false;
    hideGuide(); // 會用問問東坡了，玩法提示就不必再佔空間
    const gen = askGen;
    askPending++;
    askChain = askChain
      .then(() => handleAsk(text, gen))
      .catch((e) => { console.error(e); hideAskTyping(); })
      .finally(() => { askPending--; });
    return true;
  }

  $("#askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#askInput");
    if (!ask(inp.value)) { toast("先輸入想問東坡的話"); return; }
    inp.value = "";
  });

  // 推薦問題
  const SUGGESTIONS = ["東坡，你為何被貶黃州？", "你最想念誰？", "東坡肉怎麼煮？",
    "你真的不怕風雨嗎？", "赤壁之夜你想通了什麼？", "你想對未來的人說什麼？"];
  function renderSuggest() {
    const box = $("#suggest");
    box.innerHTML = "";
    SUGGESTIONS.forEach((q) => {
      const c = el("button", "chip", q);
      c.type = "button";
      c.onclick = () => ask(q);
      box.appendChild(c);
    });
  }
  $("#btnSuggest").onclick = () => {
    const open = $("#suggest").hidden;
    $("#suggest").hidden = !open;
    // 推薦列打開時暫代下方工具列的位置，避免小螢幕上把輸入框擠出畫面
    document.body.classList.toggle("sugg", open);
    if (open) hideGuide();
    scrollDown();
    $("#btnSuggest").setAttribute("aria-expanded", String(open));
    $("#btnSuggest").textContent = open ? "收起推薦" : "不知道問什麼？";
  };

  // 手機鍵盤：輸入時收起選項、工具列與底部導覽，讓對話區與輸入框留在可見範圍
  let kbTimer = null;
  $("#askInput").addEventListener("focus", () => {
    clearTimeout(kbTimer);
    document.body.classList.add("kb");
    scrollDown();
  });
  $("#askInput").addEventListener("blur", () => {
    // 延遲移除，避免版面在點「問」按鈕的瞬間位移而點不到
    kbTimer = setTimeout(() => { document.body.classList.remove("kb"); scrollDown(); }, 250);
  });
  function fitViewport() {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty("--app-h", Math.round(h) + "px");
    if (vv && vv.offsetTop) window.scrollTo(0, 0);
    scrollDown();
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitViewport);
    window.visualViewport.addEventListener("scroll", fitViewport);
  }
  window.addEventListener("resize", fitViewport);
  window.addEventListener("orientationchange", () => setTimeout(fitViewport, 300));

  // 新手提示（不擋畫面、不強制）：第一次進入顯示，點「知道了」或做出第一個選擇後收起
  function showGuide() { if (!S.seenGuide) $("#guide").hidden = false; }
  function hideGuide() {
    if ($("#guide").hidden) return;
    $("#guide").hidden = true;
    S.seenGuide = true;
    save();
  }
  $("#btnGuideOk").onclick = hideGuide;

  $("#btnKeys").onclick = () => {
    const wrap = el("div", "kw-list");
    KEYWORDS.forEach((k) => {
      const c = el("button", "chip", k.k[0]);
      c.type = "button";
      c.onclick = () => { closeModal(null); ask(k.k[0]); };
      wrap.appendChild(c);
    });
    modal("問問東坡：關鍵字一覽",
      ["預寫劇本互動，非即時 AI：看到關鍵字就給出事先寫好的回覆。點下面的字詞直接發問，或自己輸入句子試試看。有幾個關鍵字藏著「未來」的彩蛋……", wrap],
      [{ t: "關閉", v: null }]);
  };

  const SPEEDS = [[1, "一般"], [0.45, "快"], [0, "瞬間"]];
  function renderSpeed() {
    const cur = SPEEDS.find((s) => s[0] === S.speed) || SPEEDS[0];
    $("#btnSpeed").textContent = "速度：" + cur[1];
  }
  $("#btnSpeed").onclick = () => {
    const i = SPEEDS.findIndex((s) => s[0] === S.speed);
    S.speed = SPEEDS[(i + 1) % SPEEDS.length][0];
    save();
    renderSpeed();
    if (skipWait) skipWait();
  };
  $("#btnRestart").onclick = () => restartStory(true);

  /* =========================================================
     東坡廚房
     ========================================================= */
  const WATER = [
    { id: "little", name: "少著水", score: 40, h: 34, tip: "少著水——正合〈豬肉頌〉。" },
    { id: "half", name: "半鍋水", score: 22, h: 58, tip: "水稍多，味道淡了些。" },
    { id: "full", name: "滿鍋水", score: 6, h: 86, tip: "水太多，變成豬肉湯了。" }
  ];
  const FIRE = [
    { id: "slow", name: "文火慢燉", score: 30, sec: 14, zone: [76, 92], flames: 2, tip: "慢火，「柴頭罨煙焰不起」。" },
    { id: "mid", name: "中火", score: 18, sec: 9, zone: [79, 90], flames: 4, tip: "中火，還算穩當。" },
    { id: "high", name: "武火猛燒", score: 4, sec: 5, zone: [82, 88], flames: 7, tip: "猛火太急，外焦內硬。" }
  ];
  const COOK_LINES = [
    "鍋裡咕嘟咕嘟，肉香慢慢飄出來……",
    "蘇軾在旁邊念：「待他自熟莫催他……」",
    "隔壁鄰居探頭：「子瞻兄，煮什麼這麼香？」",
    "鍋蓋蓋得緊緊的，看不見裡面了。用鼻子聞聞看？",
    "蘇軾吞了吞口水，假裝在看書。",
    "柴火輕輕地燒著，沒有冒起大火焰。"
  ];
  const K = { water: null, fire: null, peeks: 0, prog: 0, timer: null, lineTimer: null, sneak: false };

  function kButtons(list) {
    const box = $("#kButtons");
    box.innerHTML = "";
    list.forEach((b) => {
      const btn = el("button", "btn " + (b.cls || ""), b.t);
      btn.type = "button";
      btn.onclick = b.on;
      if (b.id) btn.id = b.id;
      box.appendChild(btn);
    });
  }
  function setFlames(n) {
    const f = $("#fire");
    f.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const s = el("i");
      s.style.height = (10 + Math.random() * 14) + "px";
      s.style.animationDelay = (Math.random() * .4) + "s";
      f.appendChild(s);
    }
  }
  function waterColor(p) {
    // 由淡粉到醬紅到焦黑
    const stops = [[217, 163, 138], [168, 82, 40], [110, 40, 16], [40, 20, 10]];
    const t = Math.min(p, 100) / 100 * (stops.length - 1);
    const i = Math.min(Math.floor(t), stops.length - 2), f = t - i;
    const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
    return "rgb(" + c.join(",") + ")";
  }

  function kitchenReset() {
    kitchenStopTimers();
    Object.assign(K, { water: null, fire: null, peeks: 0, prog: 0, cooking: false, paused: false });
    $("#potWater").style.height = "0";
    $("#potWater").style.background = "";
    $("#steam").classList.remove("on");
    $("#gaugeWrap").hidden = true;
    $("#kResult").innerHTML = "";
    $("#lid").classList.remove("peek");
    setFlames(0);
    $("#kStep").textContent = "第一步：淨洗鍋，然後加多少水？";
    kButtons(WATER.map((w) => ({ t: w.name, on: () => kitchenWater(w) })));
  }
  function kitchenWater(w) {
    K.water = w;
    $("#potWater").style.height = w.h + "%";
    $("#potWater").style.background = waterColor(0);
    $("#kStep").textContent = "第二步：用什麼火？";
    kButtons(FIRE.map((f) => ({ t: f.name, on: () => kitchenFire(f) })));
  }
  function kitchenFire(f) {
    K.fire = f;
    setFlames(f.flames);
    $("#gaugeWrap").hidden = false;
    $("#zone").style.left = f.zone[0] + "%";
    $("#zone").style.width = (f.zone[1] - f.zone[0]) + "%";
    $("#gaugeFill").style.opacity = ".8";
    $("#kStep").textContent = "第三步：蓋上鍋蓋慢慢燉。火候到了（綠色區間）就起鍋！離開廚房會自動封火暫停。";
    kitchenRun();
  }
  function kitchenCookButtons() {
    kButtons([
      { t: "掀蓋偷看（扣分）", on: kitchenPeek, cls: "ghost" },
      { t: "起鍋！", on: () => kitchenServe(false), cls: "primary" }
    ]);
  }
  function kitchenStopTimers() { clearInterval(K.timer); clearInterval(K.lineTimer); K.timer = K.lineTimer = null; }
  function kitchenRun() {
    K.cooking = true;
    K.paused = false;
    setFlames(K.fire.flames);
    kitchenCookButtons();
    const step = 100 / (K.fire.sec * 10);
    kitchenStopTimers();
    K.timer = setInterval(() => {
      K.prog += step;
      $("#gaugeFill").style.width = Math.min(K.prog, 100) + "%";
      $("#potWater").style.background = waterColor(K.prog);
      if (K.prog > 15) $("#steam").classList.add("on");
      // 超過三成後鍋蓋蓋上，看不到進度
      if (K.prog > 30 && !$("#lid").classList.contains("peek")) $("#gaugeFill").style.opacity = "0";
      if (K.prog >= 100) kitchenServe(true);
    }, 100);
    K.lineTimer = setInterval(() => { $("#kStep").textContent = pick(COOK_LINES); }, 2600);
  }
  // 封火暫停：切換到其他功能分頁、或切走瀏覽器分頁時自動暫停，避免意外燒焦
  function kitchenPause(reason) {
    if (!K.cooking || K.paused) return;
    kitchenStopTimers();
    K.paused = true;
    setFlames(0);
    $("#steam").classList.remove("on");
    $("#kStep").textContent = reason === "hidden"
      ? "你離開了一下，東坡幫你把火封住了。鍋裡的肉停在原本的火候。"
      : "你離開廚房，東坡幫你把火封住了。鍋裡的肉停在原本的火候。";
    kButtons([{ t: "繼續燉", on: kitchenRun, cls: "primary" }]);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) kitchenPause("hidden"); });
  function kitchenPeek() {
    K.peeks++;
    $("#lid").classList.add("peek");
    $("#gaugeFill").style.opacity = ".8";
    toast("掀蓋偷看 −8 分。蘇軾瞪了你一眼：「莫催他！」");
    setTimeout(() => { $("#lid").classList.remove("peek"); }, 1100);
  }
  function kitchenServe(burnt) {
    kitchenStopTimers();
    K.cooking = false;
    K.paused = false;
    $("#gaugeFill").style.opacity = ".8";
    $("#steam").classList.remove("on");
    setFlames(0);
    const f = K.fire, p = Math.min(K.prog, 100);
    let timing = 0, verdict;
    if (burnt) verdict = "燒焦了！一股焦味飄滿臨皋亭。";
    else if (p >= f.zone[0] && p <= f.zone[1]) { timing = 30; verdict = "火候剛好！肉色紅亮，入口即化。"; }
    else if (p >= f.zone[0] - 8 && p < f.zone[0]) { timing = 14; verdict = "差一點點，肉還有點硬。"; }
    else if (p > f.zone[1]) { timing = 12; verdict = "燉過頭了，有點乾柴。"; }
    else verdict = "還沒熟就起鍋了！你太心急了。";
    let score = K.water.score + f.score + timing - K.peeks * 8;
    if (burnt) score = Math.round(score / 4);
    score = Math.max(0, Math.min(100, score));

    let say;
    if (score >= 90) say = "蘇軾吃了一口，拍桌大叫：「火候足時他自美！」";
    else if (score >= 70) say = "蘇軾連吃兩碗：「早晨起來打兩碗，飽得自家君莫管。」";
    else if (score >= 45) say = "蘇軾客氣地說：「嗯……別有風味。」";
    else say = "蘇軾沉默了很久，然後說：「沒關係，黃州豬肉便宜，再買一塊。」";

    const card = el("div", "result-card");
    card.appendChild(el("div", "score", score + " 分"));
    card.appendChild(el("p", null, verdict));
    card.appendChild(el("p", null, say));
    const ul = el("ul", "list small");
    ul.style.textAlign = "left";
    [K.water.tip, f.tip, K.peeks ? "掀蓋 " + K.peeks + " 次（−" + K.peeks * 8 + "）" : "全程沒掀蓋，有耐心！"]
      .forEach((t) => ul.appendChild(el("li", null, t)));
    card.appendChild(ul);
    $("#kResult").innerHTML = "";
    $("#kResult").appendChild(card);
    $("#kStep").textContent = burnt ? "焦了……" : "起鍋！";
    kButtons([{ t: "再燉一鍋", on: kitchenReset, cls: "primary" }]);

    if (S.kBest == null || score > S.kBest) { S.kBest = score; save(); }
    $("#kBest").textContent = S.kBest + " 分";
    if (score >= 90) grantSeal("chef");
    if (burnt) grantSeal("burnt");
  }

  function unlockKitchen() {
    if (!S.kitchen) { S.kitchen = true; save(); }
    renderKitchenLock();
  }
  function renderKitchenLock() {
    const open = S.kitchen || K.sneak;
    $("#kitchenLock").hidden = open;
    $("#kitchen").style.display = open ? "" : "none";
    document.querySelector('[data-tab="kitchen"]').classList.toggle("dot", S.kitchen && !S.kitchenSeen);
  }
  $("#btnSneak").onclick = () => { K.sneak = true; renderKitchenLock(); toast("噓——別讓東坡發現。"); };

  /* =========================================================
     詩詞拾句
     ========================================================= */
  let Q = null;
  function qIndex(item) { return QUIZ.indexOf(item); }
  function wrongList() { return QUIZ.filter((q, i) => S.qWrong[i] && !S.qRight[i]); }
  function quizIntro() {
    const box = $("#quizBox");
    box.innerHTML = "";
    const card = el("div", "q-card center");
    const got = QUIZ.filter((q, i) => S.qRight[i]).length;
    card.appendChild(el("p", null, "題庫共 " + QUIZ.length + " 題，有黃州時期的作品，也有東坡一生其他名句。"));
    const bar = el("div", "q-bar");
    const fill = el("span");
    fill.style.width = Math.round(got / QUIZ.length * 100) + "%";
    bar.appendChild(fill);
    card.appendChild(bar);
    card.appendChild(el("p", "muted", "已答對過 " + got + " / " + QUIZ.length + " 題"));
    const b = el("button", "btn primary big", "開始一輪");
    b.onclick = () => quizStart(false);
    card.appendChild(b);
    const wl = wrongList();
    if (wl.length) {
      const r = el("button", "btn ghost", "複習答錯的題目（" + wl.length + "）");
      r.style.marginTop = "10px";
      r.onclick = () => quizStart(true);
      card.appendChild(el("div")).appendChild(r);
    }
    box.appendChild(card);
  }
  function quizStart(review) {
    // 一般模式優先出「還沒答對過」的題目，讓玩家逐步收集全部 30 題
    let list;
    if (review) list = shuffle(wrongList()).slice(0, 5);
    else {
      const fresh = shuffle(QUIZ.filter((q, i) => !S.qRight[i]));
      list = fresh.concat(shuffle(QUIZ.filter((q, i) => S.qRight[i]))).slice(0, 5);
      list = shuffle(list);
    }
    Q = { list, i: 0, score: 0, review: !!review };
    renderQ();
  }
  function renderQ() {
    const box = $("#quizBox");
    box.innerHTML = "";
    const item = Q.list[Q.i];
    const card = el("div", "q-card");
    const prog = el("div", "q-progress");
    prog.append(el("span", null, (Q.review ? "複習・" : "") + "第 " + (Q.i + 1) + " / " + Q.list.length + " 題"), el("span", null, "答對 " + Q.score));
    card.appendChild(prog);
    card.appendChild(el("div", "q-text", item.q));
    const opts = el("div", "q-opts");
    const order = shuffle(item.o.map((t, idx) => ({ t, idx })));
    const btns = [];
    order.forEach((o) => {
      const b = el("button", "q-opt", o.t);
      b.type = "button";
      b.onclick = () => {
        btns.forEach((x) => { x.disabled = true; });
        const right = o.idx === item.a;
        const qi = qIndex(item);
        if (right) { Q.score++; S.qRight[qi] = true; } else S.qWrong[qi] = true;
        save();
        if (QUIZ.every((q, i) => S.qRight[i])) grantSeal("quizall");
        btns.forEach((x, k) => { if (order[k].idx === item.a) x.classList.add("right"); });
        if (!right) b.classList.add("wrong");
        const ex = el("div", "q-explain");
        ex.appendChild(el("b", null, right ? "✔ 答對了！" : "✘ 正解：" + item.o[item.a]));
        ex.appendChild(el("div", null, "出處：" + item.src));
        card.appendChild(ex);
        const next = el("button", "btn primary", Q.i + 1 < Q.list.length ? "下一題" : "看成績");
        next.style.marginTop = "12px";
        next.onclick = () => { Q.i++; Q.i < Q.list.length ? renderQ() : quizEnd(); };
        card.appendChild(next);
        prog.lastChild.textContent = "答對 " + Q.score;
      };
      btns.push(b);
      opts.appendChild(b);
    });
    card.appendChild(opts);
    box.appendChild(card);
  }
  function quizEnd() {
    const box = $("#quizBox");
    box.innerHTML = "";
    const card = el("div", "q-card center");
    const s = Q.score, n = Q.list.length;
    card.appendChild(el("h3", null, (Q.review ? "複習完成：" : "") + "答對 " + s + " / " + n));
    const words = ["蘇軾：「沒關係，我當年也背得很辛苦。」", "蘇軾：「有進步的空間，好事。」", "蘇軾：「還不錯，再來一輪？」",
      "蘇軾：「不錯不錯！」", "蘇軾：「差一點就全對了，可惜可惜！」", "蘇軾：「小友莫非是我肚子裡的蛔蟲？」"];
    card.appendChild(el("p", null, words[Math.round(s / n * 5)]));
    const got = QUIZ.filter((q, i) => S.qRight[i]).length;
    card.appendChild(el("p", "muted", "題庫進度：已答對過 " + got + " / " + QUIZ.length + " 題"));
    const row = el("div", "row");
    row.style.justifyContent = "center";
    const b = el("button", "btn primary", "再來一輪");
    b.onclick = () => quizStart(false);
    const back = el("button", "btn ghost", "回到題庫");
    back.onclick = quizIntro;
    row.append(b, back);
    card.appendChild(row);
    box.appendChild(card);
    if (!Q.review) {
      if (S.qBest == null || s > S.qBest) { S.qBest = s; save(); }
      $("#qBest").textContent = S.qBest + " / 5";
      if (s === 5) grantSeal("scholar");
    }
  }

  /* =========================================================
     遊歷・黃州地圖（V2）
     ========================================================= */
  let curPlace = null;
  const NEED_LABEL = { ch2: "第二章", ch4: "第四章", ch5: "第五章", END: "任一結局" };
  function placeOpen(p) { return !p.need || !!S.reached[p.need]; }

  function renderMap() {
    const pins = $("#mapPins");
    if (!pins) return;
    pins.innerHTML = "";
    PLACES.forEach((p) => {
      const open = placeOpen(p);
      const b = el("button", "pin" + (open ? "" : " locked") + (S.visited[p.id] ? " done" : "") + (curPlace === p.id ? " cur" : ""));
      b.type = "button";
      b.style.left = p.x + "%";
      b.style.top = p.y + "%";
      b.setAttribute("aria-label", p.name + (open ? (S.visited[p.id] ? "（已遊歷）" : "") : "（未開放）"));
      b.appendChild(el("span", "pin-ic", open ? p.icon : "🔒"));
      b.appendChild(el("span", "pin-name", p.name));
      b.onclick = () => showPlace(p.id);
      pins.appendChild(b);
    });
    const n = PLACES.filter((p) => S.visited[p.id]).length;
    $("#mapCount").textContent = n + " / " + PLACES.length;
    if (!curPlace) {
      $("#placeBox").innerHTML = "";
      $("#placeBox").appendChild(el("p", "muted center", "點地圖上的地點開始遊歷。🔒 的地點要隨劇情推進才會開放。"));
    }
  }

  function showPlace(id) {
    meditateStop();
    const p = PLACES.find((x) => x.id === id);
    curPlace = id;
    renderMap();
    const box = $("#placeBox");
    box.innerHTML = "";
    const card = el("div", "place-card");
    const h = el("h3", null, p.icon + " " + p.name);
    if (S.visited[p.id]) h.appendChild(el("small", "visited", "　已遊歷"));
    card.appendChild(h);
    if (!placeOpen(p)) {
      card.appendChild(el("p", "muted", "這裡還沒開放。完成" + (NEED_LABEL[p.need] || p.need) + "後再來吧。"));
      box.appendChild(card);
      return;
    }
    const fact = el("div", "notecard");
    fact.appendChild(el("span", "tag note", "箋"));
    fact.appendChild(document.createTextNode(p.fact));
    fact.appendChild(el("span", "src", "出處：" + p.src));
    card.appendChild(fact);
    const say = el("div", "msg su");
    say.appendChild(el("span", "avatar", "軾"));
    const bub = el("div", "bubble");
    bub.appendChild(el("span", "tag chuang", "創"));
    bub.appendChild(document.createTextNode(p.su));
    say.appendChild(bub);
    card.appendChild(say);
    const act = el("div", "place-act");
    card.appendChild(act);
    if (p.type === "meditate") renderMeditate(p, act);
    else renderPlaceQ(p, act);
    box.appendChild(card);
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function visit(p) {
    if (S.visited[p.id]) return;
    S.visited[p.id] = true;
    save();
    toast("🗺️ 遊歷：" + p.name);
    if (p.meet) meet(p.meet);
    if (PLACES.every((x) => S.visited[x.id])) grantSeal("traveler");
    renderMap();
  }

  function renderPlaceQ(p, box) {
    box.appendChild(el("p", "q-mini", "❓ " + p.q.t));
    const opts = el("div", "q-opts");
    const order = shuffle(p.q.o);
    const btns = [];
    order.forEach((o) => {
      const b = el("button", "q-opt", o[0]);
      b.type = "button";
      b.onclick = () => {
        btns.forEach((x) => { x.disabled = true; });
        btns.forEach((x, k) => { if (order[k][2]) x.classList.add("right"); });
        if (!o[2]) b.classList.add("wrong");
        const r = el("div", "msg su");
        r.appendChild(el("span", "avatar", "軾"));
        const bb = el("div", "bubble");
        bb.appendChild(el("span", "tag chuang", "創"));
        bb.appendChild(document.createTextNode(o[1]));
        r.appendChild(bb);
        box.appendChild(r);
        visit(p);
      };
      btns.push(b);
      opts.appendChild(b);
    });
    box.appendChild(opts);
  }

  // 安國寺：跟著呼吸默坐三回（約 18 秒），離開分頁即中止
  let medTimer = null;
  function meditateStop() {
    if (medTimer) { clearInterval(medTimer); medTimer = null; }
  }
  function renderMeditate(p, box) {
    const circle = el("div", "breath");
    const label = el("div", "breath-label", "準備好了就開始");
    const b = el("button", "btn primary", S.visited[p.id] ? "再坐一回" : "開始默坐");
    b.type = "button";
    box.append(circle, label, b);
    b.onclick = () => {
      b.disabled = true;
      let t = 0; // 單位：0.5 秒；每回 吸 3 秒＋吐 3 秒，共 3 回
      const total = 36;
      meditateStop();
      const tick = () => {
        const phase = Math.floor(t / 6) % 2; // 0 吸 1 吐
        const round = Math.floor(t / 12) + 1;
        circle.classList.toggle("in", phase === 0);
        label.textContent = (phase === 0 ? "吸氣……" : "吐氣……") + "　第 " + round + " / 3 回";
        t++;
        if (t > total) {
          meditateStop();
          circle.classList.remove("in");
          label.textContent = "心靜下來，江聲就聽得見了。";
          b.disabled = false;
          b.textContent = "再坐一回";
          grantSeal("meditate");
          visit(p);
        }
      };
      tick();
      medTimer = setInterval(tick, 500);
    };
  }

  /* ---------- 人物誌 ---------- */
  function renderPeople() {
    const g = $("#peopleGrid");
    if (!g) return;
    g.innerHTML = "";
    PEOPLE.forEach((p) => {
      const got = !!S.people[p.id];
      const b = el("button", "person" + (got ? "" : " locked"));
      b.type = "button";
      b.appendChild(el("span", "p-face", got ? p.name.slice(-1) : "？"));
      b.appendChild(el("b", null, got ? p.name : "？？？"));
      b.appendChild(el("small", null, got ? p.rel : "未結識"));
      b.onclick = () => {
        if (!got) { toast("結識方式：" + p.hint); return; }
        const body = [];
        body.push(el("p", "muted", [p.zi, p.rel].filter(Boolean).join("・")));
        const d = el("p");
        d.appendChild(el("span", "tag shi", "史"));
        d.appendChild(document.createTextNode(p.desc));
        body.push(d);
        const l = el("p");
        l.appendChild(el("span", "tag chuang", "創"));
        l.appendChild(document.createTextNode("東坡說：「" + p.line + "」"));
        body.push(l);
        modal(p.name, body, [{ t: "關閉", v: null }]);
      };
      g.appendChild(b);
    });
    $("#peopleCount").textContent = PEOPLE.filter((p) => S.people[p.id]).length + " / " + PEOPLE.length;
  }

  /* =========================================================
     行囊
     ========================================================= */
  function renderBag() {
    const eg = $("#endGrid");
    eg.innerHTML = "";
    ENDINGS.forEach((e) => {
      const got = !!S.endings[e.id];
      const d = el("div", "end-item" + (got ? "" : " locked"));
      d.appendChild(el("div", "ic", e.icon));
      d.appendChild(el("b", null, got ? e.name : "？？？"));
      d.appendChild(el("small", null, got ? e.desc : "提示：" + e.hint));
      eg.appendChild(d);
    });
    $("#endCount").textContent = ENDINGS.filter((e) => S.endings[e.id]).length + " / " + ENDINGS.length;

    const sg = $("#sealGrid");
    sg.innerHTML = "";
    SEALS.forEach((s) => {
      const got = !!S.seals[s.id];
      const b = el("button", "seal" + (got ? "" : " locked"));
      b.type = "button";
      b.appendChild(el("div", "stamp", got ? s.name : "？"));
      b.appendChild(el("small", null, got ? s.name : "未獲得"));
      b.onclick = () => toast((got ? "「" + s.name + "」：" : "解鎖條件：") + s.hint);
      sg.appendChild(b);
    });
    $("#sealCount").textContent = Object.keys(S.seals).filter((k) => S.seals[k]).length + " / " + SEALS.length;
    renderFortune();
    renderPeople();
  }

  function renderFortune(anim) {
    const box = $("#fortuneBox");
    box.innerHTML = "";
    if (S.fortuneDay === todayKey() && S.fortuneIdx != null) {
      const f = FORTUNES[S.fortuneIdx];
      box.appendChild(el("div", "lv", f.lv));
      box.appendChild(el("div", "line", f.s));
      box.appendChild(el("div", "src", "蘇軾" + f.src));
      const j = el("div", "jie");
      j.appendChild(el("span", "tag chuang", "創"));
      j.appendChild(document.createTextNode("解籤：" + f.jie));
      box.appendChild(j);
      box.appendChild(el("p", "muted", "明天再來抽新的一支。"));
      if (anim) box.firstChild.animate([{ opacity: 0 }, { opacity: 1 }], 500);
    } else {
      const stick = el("div", "stick", "🎋");
      box.appendChild(stick);
      box.appendChild(el("p", "muted", "每天一支，籤詩皆為蘇軾原句，解籤為本作的趣味解讀。"));
      const b = el("button", "btn primary", "搖一支籤");
      b.onclick = () => {
        b.disabled = true;
        stick.classList.add("shake");
        setTimeout(() => {
          S.fortuneDay = todayKey();
          S.fortuneIdx = Math.floor(Math.random() * FORTUNES.length);
          save();
          grantSeal("fortune");
          renderFortune(true);
        }, 900);
      };
      box.appendChild(b);
    }
  }

  $("#btnShare").onclick = async () => {
    const ends = ENDINGS.filter((e) => S.endings[e.id]).map((e) => e.name);
    const seals = Object.keys(S.seals).filter((k) => S.seals[k]).length;
    const text = "我在《東坡穿越記・黃州一〇八二》和蘇軾聊了天！\n解鎖結局：" + (ends.length ? ends.join("、") : "尚未") +
      "\n收集印章：" + seals + " / " + SEALS.length + "\n" + location.href;
    try {
      if (navigator.share) { await navigator.share({ title: "東坡穿越記", text }); return; }
      await navigator.clipboard.writeText(text);
      toast("已複製到剪貼簿，可以貼給朋友了！");
    } catch (e) {
      modal("分享文字", [text], [{ t: "關閉", v: null }]);
    }
  };

  $("#btnReset").onclick = async () => {
    const ok = await modal("清除所有紀錄？", "所有劇情進度、結局、印章、成績都會刪除，無法復原。",
      [{ t: "取消", v: false }, { t: "全部清除", v: true, cls: "danger" }]);
    if (!ok) return;
    playToken++;
    cancelAsks();
    hideTyping();
    kitchenStopTimers();
    meditateStop();
    curPlace = null;
    try { localStorage.removeItem(LS_KEY); } catch (e) { /* 忽略 */ }
    S = defaultState();
    logEl.innerHTML = "";
    choicesEl.innerHTML = "";
    K.sneak = false;
    kitchenReset();
    $("#kBest").textContent = "—";
    $("#qBest").textContent = "—";
    updateMeters();
    renderSpeed();
    renderInstall();
    renderKitchenLock();
    renderBag();
    renderMap();
    quizIntro();
    setNight(false);
    showSplash();
    toast("紀錄已清除");
  };

  /* =========================================================
     畫面切換
     ========================================================= */
  function switchTab(name) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + name));
    document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    $("#meters").style.visibility = name === "chat" ? "visible" : "hidden";
    if (name !== "kitchen") kitchenPause("tab");
    if (name === "kitchen" && S.kitchen && !S.kitchenSeen) { S.kitchenSeen = true; save(); renderKitchenLock(); }
    if (name === "bag") { renderBag(); document.querySelector('[data-tab="bag"]').classList.remove("dot"); }
    if (name === "map") renderMap(); else meditateStop();
    if (name === "quiz" && (!Q || Q.i >= Q.list.length)) quizIntro();
    if (name === "chat") {
      document.querySelector('[data-tab="chat"]').classList.remove("dot");
      scrollDown();
    }
  }
  document.querySelectorAll(".tabbar button").forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });

  function showMain() {
    $("#splash").classList.remove("active");
    $("#main").classList.add("active");
    showGuide();
  }
  function showSplash() {
    $("#main").classList.remove("active");
    $("#splash").classList.add("active");
    $("#btnContinue").hidden = !S.node;
  }

  $("#btnStart").onclick = async () => {
    if (S.node) {
      const ok = await modal("開始新的旅程？",
        "你有一段還沒走完（或已走完）的旅程。開始新旅程會覆蓋目前的劇情進度與知己值；已收集的結局、印章、廚房與拾句成績都會保留。",
        [{ t: "取消", v: false }, { t: "開始新旅程", v: true, cls: "primary" }]);
      if (!ok) return;
      restartStory(false);
    } else { showMain(); switchTab("chat"); runNode("start"); }
  };
  $("#btnContinue").onclick = continueStory;

  // 彩蛋：連點月亮三下
  let moonClicks = 0;
  $("#moon").onclick = () => {
    moonClicks++;
    $("#moon").classList.toggle("lit", moonClicks % 2 === 1);
    if (moonClicks === 3) {
      grantSeal("moon");
      setTimeout(() => toast("「明月幾時有？把酒問青天。」——東坡在九百年前也看著同一個月亮。"), 1200);
    }
  };

  /* ---------- 安裝成 App（PWA） ---------- */
  const isStandalone = () =>
    (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  let installEvt = null;

  function installHelp() {
    const steps = isIOS
      ? ["用 Safari 開啟本頁", "點下方的「分享」按鈕（方框加向上箭頭）", "選「加入主畫面」，再按「新增」"]
      : ["用 Chrome 開啟本頁", "點右上角「⋮」選單", "選「安裝應用程式」或「加到主畫面」"];
    const ol = el("ol", "install-steps");
    steps.forEach((t) => ol.appendChild(el("li", null, t)));
    modal("安裝到手機", ["裝好後會出現在手機桌面，全螢幕開啟，沒有網路也能玩；進度一樣存在這支手機裡。", ol],
      [{ t: "知道了", v: null, cls: "primary" }]);
  }
  function renderInstall() {
    // 已經是 App 模式就不顯示；Android 等到瀏覽器允許安裝，iOS 則顯示教學
    $("#btnInstall").hidden = isStandalone() || !(installEvt || isIOS);
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvt = e;
    renderInstall();
  });
  window.addEventListener("appinstalled", () => {
    installEvt = null;
    renderInstall();
    toast("已安裝！之後可以從手機桌面直接開啟。");
  });
  $("#btnInstall").onclick = async () => {
    if (!installEvt) { installHelp(); return; }
    const evt = installEvt;
    installEvt = null;
    try { await evt.prompt(); await evt.userChoice; } catch (e) { /* 使用者關閉 */ }
    renderInstall();
  };
  const howBtn = $("#btnInstallHow");
  if (howBtn) howBtn.onclick = installHelp;

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch((e) => console.warn("離線快取未啟用", e));
    });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    const tl = $("#timeline");
    TIMELINE.forEach(([y, t, hl]) => {
      const li = el("li", hl ? "hl" : "");
      li.appendChild(el("b", null, y));
      li.appendChild(document.createTextNode(t));
      tl.appendChild(li);
    });
    updateMeters();
    renderSpeed();
    renderKitchenLock();
    kitchenReset();
    if (S.kBest != null) $("#kBest").textContent = S.kBest + " 分";
    if (S.qBest != null) $("#qBest").textContent = S.qBest + " / 5";
    quizIntro();
    renderSuggest();
    renderMap();
    renderBag();
    fitViewport();
    showSplash();
  }
  init();
})();
