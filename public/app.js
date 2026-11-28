// BOW's live app. Polls /api/state and renders with textContent only, so
// nothing from the market or the model can ever run as code here.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const HOOK_AT = 22.0; // "Bow to the undefeated" drops here in the anthem
  const POSES = {
    cocky: ["/img/bow_1_cocky.webp", "BOW, a small robot rapper with cable dreads, arms crossed and looking smug"],
    panic: ["/img/bow_2_panic.webp", "BOW panicking, red ring eyes, hands on his helmet"],
    denial: ["/img/bow_3_denial.webp", "BOW rolling his eyes and shrugging"],
    rewind: ["/img/bow_4_rewind.webp", "BOW with a rewind symbol glowing on his visor, fist up"],
  };
  const money = (n) => (n == null || !isFinite(n) ? "" :
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 }).format(n));
  const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const secs = (n) => (n >= 90 ? `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, "0")}s` : `${n}s`);
  const coinName = (t) => `$${String(t ?? "").replace(/^\$+/, "")}`;
  const pctText = (n) => `${n >= 0 ? "+" : ""}${Number(n).toFixed(2)}%`;
  const ago = (iso) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };

  let state = null;
  let lastBarAt = null;
  let lastWinKey = null;
  let seenEvents = new Set();
  let firstRender = true;
  let misses = 0;
  let wasRewinding = false;
  let soundOn = false;
  let clockTimer = null;
  let speakTimer = null;

  // ================= navigation =================
  const VIEWS = ["live", "trades", "receipts", "how"];
  function route() {
    const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "live";
    document.querySelectorAll(".view").forEach((el) => { el.hidden = el.dataset.view !== v; });
    document.querySelectorAll(".tabs a").forEach((a) => {
      if (a.dataset.tab === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (v === "live") requestAnimationFrame(drawChart);
    if (v === "receipts") loadReceipts();
  }
  window.addEventListener("hashchange", route);

  // ================= light / dark =================
  const root = document.documentElement;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  function applyTheme(t, save) {
    root.dataset.theme = t;
    $("theme").setAttribute("aria-label", t === "dark" ? "Switch to light mode" : "Switch to dark mode");
    if (themeMeta) themeMeta.content = t === "dark" ? "#120c21" : "#ffffff";
    if (save) { try { localStorage.setItem("bow-theme", t); } catch { /* storage blocked: still switches for this visit */ } }
  }
  applyTheme(root.dataset.theme === "dark" ? "dark" : "light", false);
  $("theme").addEventListener("click", () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark", true));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
    let picked = null;
    try { picked = localStorage.getItem("bow-theme"); } catch { /* none */ }
    if (!picked) applyTheme(e.matches ? "dark" : "light", false);
  });

  // ================= sound =================
  const anthem = $("anthem");
  const voice = $("voice");
  const sfx = $("rewind-sfx");
  const MUSIC = 0.55, DUCKED = 0.12;
  anthem.volume = MUSIC;
  // iPhones ignore audio.volume, so there the beat is ducked through a Web Audio gain node instead
  const volumeWorks = Math.abs(anthem.volume - MUSIC) < 0.01;
  let actx = null, gain = null, unlocked = false;
  function musicLevel(v) {
    if (gain) gain.gain.setTargetAtTime(v, actx.currentTime, 0.12);
    else anthem.volume = v;
  }
  // must run inside a tap: iOS only lets each audio element play later if it played once from a tap
  function unlockAudio() {
    if (unlocked) return;
    unlocked = true;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* older Safari */ }
    if (!volumeWorks) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        try {
          actx = new AC();
          gain = actx.createGain();
          gain.gain.value = MUSIC;
          actx.createMediaElementSource(anthem).connect(gain).connect(actx.destination);
        } catch { actx = null; gain = null; }
      }
    }
    for (const el of [voice, sfx]) {
      if (!el.src) el.src = "/audio/rewind.mp3";
      el.muted = true;
      const p = el.play();
      if (p) p.then(() => { el.pause(); el.currentTime = 0; el.muted = false; }).catch(() => { el.muted = false; });
      else el.muted = false;
    }
  }
  document.addEventListener("visibilitychange", () => { if (actx && !document.hidden) actx.resume().catch(() => {}); });

  function setSound(on) {
    soundOn = on;
    $("sound").setAttribute("aria-pressed", String(on));
    $("sound").textContent = on ? "Sound on" : "Sound off";
    if (on) { unlockAudio(); if (actx) actx.resume().catch(() => {}); if (anthem.paused) anthem.play().catch(() => {}); }
    else { anthem.pause(); voice.pause(); setSpeaking(false); }
  }
  function playFrom(t) { // jump the looping anthem to a moment (the hook)
    if (!soundOn) return;
    try { anthem.currentTime = t; } catch { /* not loaded yet */ }
    anthem.play().catch(() => {});
  }
  function playRewindSfx() {
    if (!soundOn) return;
    anthem.pause(); voice.pause();
    sfx.currentTime = 0;
    sfx.play().catch(() => {});
  }
  function setSpeaking(on) {
    document.body.dataset.speaking = on ? "1" : "0";
    musicLevel(on ? DUCKED : MUSIC); // the beat dips while BOW talks
  }
  // BOW's real voice: a short outburst his Sprite recorded with ElevenLabs.
  // He only speaks on a loss or a win; every other bar is just text.
  function sayLine(url) {
    clearTimeout(speakTimer);
    if (!url || !url.startsWith("/voice/")) return;
    if (soundOn) {
      voice.src = url;
      voice.play().catch(() => setSpeaking(false));
    } else { // muted: the visor still mouths it
      setSpeaking(true);
      speakTimer = setTimeout(() => setSpeaking(false), 1800);
    }
  }
  voice.addEventListener("play", () => { if (!voice.muted) setSpeaking(true); });
  voice.addEventListener("ended", () => setSpeaking(false));
  voice.addEventListener("pause", () => setSpeaking(false));
  voice.addEventListener("error", () => setSpeaking(false));

  function enterApp(withSound) {
    $("enter").hidden = true;
    setSound(withSound);
    if (withSound) playFrom(0);
  }
  $("enter-sound").addEventListener("click", () => enterApp(true));
  $("enter-quiet").addEventListener("click", () => enterApp(false));
  $("sound").addEventListener("click", () => setSound(!soundOn));
  $("play").addEventListener("click", () => {
    if (anthem.paused) { if (!soundOn) setSound(true); else anthem.play().catch(() => {}); } else anthem.pause();
  });
  anthem.addEventListener("play", () => { $("play").setAttribute("aria-pressed", "true"); $("play").setAttribute("aria-label", "Pause the anthem"); });
  anthem.addEventListener("pause", () => { $("play").setAttribute("aria-pressed", "false"); $("play").setAttribute("aria-label", "Play the anthem"); });
  anthem.addEventListener("timeupdate", () => {
    $("progress").style.width = anthem.duration ? `${(anthem.currentTime / anthem.duration) * 100}%` : "0";
  });

  // BOW's face crawls along the bottom of the page, following your mouse while it's near the buttons
  const enterEl = $("enter"), peek = $("peek"), zone = $("enter-actions");
  function peekAt(x) {
    const half = (peek.offsetWidth || 160) * 0.55;
    const btns = zone.getBoundingClientRect();
    const left = btns.left + 48 - half, right = btns.right - 48 + half; // keep clear of the buttons
    if (x > left && x < right) x = x - left < right - x ? left : right;
    enterEl.style.setProperty("--peek-x", `${Math.min(innerWidth - half, Math.max(half, x))}px`);
  }
  zone.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { peekAt(e.clientX); enterEl.classList.add("peeking"); } });
  zone.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") peekAt(e.clientX); });
  zone.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") enterEl.classList.remove("peeking"); });
  zone.addEventListener("focusin", () => { peekAt(innerWidth / 2); enterEl.classList.add("peeking"); });
  zone.addEventListener("focusout", () => enterEl.classList.remove("peeking"));
  if (window.matchMedia("(hover: none)").matches) { // phones can't hover: he just shows up
    setTimeout(() => { peekAt(innerWidth * 0.76); enterEl.classList.add("peeking"); }, 1400);
  }

  // ================= the page feels the market =================
  function feel(s) {
    const p = s.position;
    const pnl = p ? Number(p.pnlPct) || 0 : 0;
    // fear: how far the price has fallen from "the top" towards the panic line (0..1)
    const room = p ? p.entry - p.panicAt : 0;
    const fear = p && room > 0 && p.last < p.entry ? Math.min(1, (p.entry - p.last) / room) : 0;
    const greed = p && pnl > 0 ? Math.min(1, pnl / 3) : 0;
    const b = document.body;
    b.style.setProperty("--fear", fear.toFixed(3));
    b.style.setProperty("--greed", greed.toFixed(3));
    b.classList.toggle("scared", fear > 0.55 && s.mood !== "panic");
    b.classList.toggle("greedy", greed > 0.2);
  }
  function confetti() {
    const box = $("confetti");
    const colors = ["#3fd6e8", "#e46ed6", "#b07ed6", "#2b1d4e"];
    for (let i = 0; i < 28; i++) {
      const w = document.createElement("i");
      w.textContent = "W";
      w.style.left = `${Math.random() * 100}%`;
      w.style.color = colors[i % colors.length];
      w.style.animationDelay = `${Math.random() * 0.6}s`;
      w.style.fontSize = `${1 + Math.random() * 1.6}rem`;
      w.style.setProperty("--spin", `${Math.round((Math.random() - 0.5) * 720)}deg`);
      box.appendChild(w);
    }
    setTimeout(() => box.replaceChildren(), 3600);
  }

  // ================= chart (black screen) =================
  function drawChart() {
    const canvas = $("chart");
    if (!canvas.offsetParent) return;
    const box = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(box.width * dpr);
    canvas.height = Math.round(box.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);
    const p = state?.position;
    const has = !!(p && p.ticks && p.ticks.length);
    $("radar").hidden = has;
    if (!has) return;

    const W = box.width, H = box.height, padL = 6, padR = 70, padT = 12, padB = 22;
    const ticks = p.ticks, t0 = ticks[0].t;
    const tEnd = Math.max(ticks[ticks.length - 1].t, t0 + (state.holdSeconds || 120) * 1000);
    const vals = ticks.map((k) => k.p).concat([p.entry, p.panicAt]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || hi * 0.02) * 0.2;
    lo -= pad; hi += pad;
    const x = (t) => padL + ((t - t0) / (tEnd - t0)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

    // grid
    ctx.strokeStyle = "#231a38"; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const gy = padT + (i / 4) * (H - padT - padB); ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke(); }
    // danger zone under the panic line
    ctx.fillStyle = "rgba(255, 90, 120, 0.08)";
    ctx.fillRect(padL, y(p.panicAt), W - padL - padR, H - padB - y(p.panicAt));

    const hline = (v, color, label) => {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(W - padR, y(v)); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = color; ctx.font = "700 12px system-ui, sans-serif";
      ctx.fillText(label, W - padR + 8, y(v) + 4); ctx.restore();
    };
    hline(p.entry, "#e46ed6", "the top");
    hline(p.panicAt, "#ff5a78", "panic");

    const up = p.last >= p.entry;
    const color = up ? "#3fd6e8" : "#ff5a78";
    const grad = ctx.createLinearGradient(0, padT, 0, H - padB);
    grad.addColorStop(0, up ? "rgba(63, 214, 232, 0.35)" : "rgba(255, 90, 120, 0.3)");
    grad.addColorStop(1, "rgba(12, 8, 22, 0)");
    ctx.beginPath();
    ticks.forEach((k, i) => (i ? ctx.lineTo(x(k.t), y(k.p)) : ctx.moveTo(x(k.t), y(k.p))));
    ctx.lineTo(x(ticks[ticks.length - 1].t), H - padB); ctx.lineTo(x(t0), H - padB); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    ticks.forEach((k, i) => (i ? ctx.lineTo(x(k.t), y(k.p)) : ctx.moveTo(x(k.t), y(k.p))));
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineJoin = "round";
    ctx.shadowColor = color; ctx.shadowBlur = 10; ctx.stroke(); ctx.shadowBlur = 0;

    const last = ticks[ticks.length - 1];
    ctx.beginPath(); ctx.arc(x(last.t), y(last.p), 6, 0, Math.PI * 2);
    ctx.fillStyle = "#0c0816"; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = color; ctx.stroke();

    ctx.fillStyle = "#8f83a8"; ctx.font = "12px system-ui, sans-serif";
    const secs = Math.round((tEnd - t0) / 1000);
    for (let s = 0; s <= secs; s += 30) ctx.fillText(`${s}s`, x(t0 + s * 1000) - 6, H - 4);
  }
  window.addEventListener("resize", drawChart);

  // ================= step tracker =================
  function currentStep(s) {
    const recentWin = s.events?.[0]?.kind === "win" && Date.now() - new Date(s.events[0].t).getTime() < 90000;
    if (s.phase === "scouting") return { now: 0 };
    if (s.phase === "holding") return { now: 3 };
    if (s.phase === "erasing" || s.mood === "rewind") return { now: 4, result: "bad", label: "Rewind" };
    if (recentWin) return { now: 4, result: "win", label: "Win" };
    return { now: -1 };
  }
  function renderSteps(s) {
    const st = currentStep(s);
    document.querySelectorAll(".steps .step").forEach((el) => {
      const i = Number(el.dataset.i);
      el.classList.toggle("done", st.now >= 0 && i < st.now);
      el.classList.toggle("now", i === st.now && !st.result);
      el.classList.toggle("win", i === 4 && st.result === "win");
      el.classList.toggle("bad", i === 4 && st.result === "bad");
    });
    document.querySelectorAll(".steps .flow").forEach((el, i) => {
      el.classList.toggle("on", st.now > i);
      el.classList.toggle("bad", st.result === "bad");
    });
    $("result-label").textContent = st.label || "Win or rewind";
  }

  // ================= views =================
  function renderLive(s) {
    document.body.dataset.mood = s.mood;
    document.body.dataset.phase = s.phase;
    const [src, alt] = POSES[s.mood] || POSES.cocky;
    const img = $("pose");
    if (!img.src.endsWith(src)) { img.src = src; img.alt = alt; }

    if (s.lastBarAt && s.lastBarAt !== lastBarAt) {
      $("bar").textContent = s.lastBar || "";
      const b = document.querySelector(".bubble");
      b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
      if (lastBarAt !== null) sayLine(s.lastVoice);
      lastBarAt = s.lastBarAt;
    } else if (lastBarAt === null) {
      $("bar").textContent = s.lastBar || "";
    }

    renderSteps(s);
    const p = s.position;
    $("c-ticker").textContent = p ? coinName(p.ticker) : "No trade right now";
    $("c-price").textContent = p ? money(p.last) : "";
    $("c-pnl").textContent = p ? pctText(p.pnlPct) : "";
    $("c-pnl").className = `pnl ${p ? (p.pnlPct >= 0 ? "up" : "down") : ""}`;
    const nextIn = s.nextRoundAt ? Math.max(0, Math.ceil((new Date(s.nextRoundAt).getTime() - Date.now()) / 1000)) : null;
    $("radar-text").textContent = s.phase === "scouting" ? "Scouting Solana for the top…"
      : nextIn != null && s.resting === "limit" ? `Taking a breather (max ${s.maxPerHour} trades an hour). Next trade in ${secs(nextIn)}`
      : nextIn != null ? (nextIn > 0 ? `Next trade in ${secs(nextIn)}` : "Starting a trade…")
      : "Waiting for BOW's next trade";
    const held = p ? (Date.now() - new Date(p.openedAt).getTime()) / 1000 : 0;
    const hold = s.holdSeconds || 120;
    $("hold-bar").style.width = p ? `${Math.min(100, (held / hold) * 100)}%` : "0";
    $("countdown").textContent = p ? `Sells in ${Math.max(0, Math.ceil(hold - held))}s` : "";
    drawChart();

    $("wins").textContent = String(s.wins);
    $("n-trade").textContent = p ? pctText(p.pnlPct) : "–";
    $("n-trade").className = p ? (p.pnlPct >= 0 ? "up" : "down") : "";
    $("n-bank").textContent = usd0.format(s.bankrollUsd);
  }

  function renderTrades(s) {
    const list = $("feed");
    const events = s.events || [];
    if (!events.length) {
      const li = document.createElement("li"); li.className = "empty"; li.textContent = "Nothing yet. BOW's next trade will show up here.";
      list.replaceChildren(li);
    } else {
      const now = new Set();
      list.replaceChildren(...events.map((e) => {
        const key = `${e.t}|${e.text}`; now.add(key);
        const li = document.createElement("li");
        li.className = `k-${e.kind}${!firstRender && !seenEvents.has(key) ? " new" : ""}`;
        const span = document.createElement("span"); span.textContent = e.text;
        const time = document.createElement("time"); time.dateTime = e.t; time.textContent = ago(e.t);
        li.append(span, time);
        return li;
      }));
      seenEvents = now; // rows that vanished after a rewind are simply gone
    }
    const wl = $("wins-list");
    const hist = s.history || [];
    if (!hist.length) {
      const li = document.createElement("li"); li.className = "nb-empty"; li.textContent = "no W's yet. he's due one.";
      wl.replaceChildren(li);
    } else {
      // his W's, written out proudly in his notepad. No scribbles here.
      wl.replaceChildren(...hist.slice(0, 12).map((h) => {
        const li = document.createElement("li");
        const tick = document.createElement("span"); tick.className = "tick"; tick.textContent = "✓";
        const b = document.createElement("span"); b.textContent = coinName(h.ticker);
        const g = document.createElement("span"); g.className = "gain"; g.textContent = pctText(h.pnlPct);
        const t = document.createElement("time"); t.className = "d"; t.dateTime = h.at || ""; t.textContent = h.at ? ago(h.at) : "";
        li.append(tick, b, g, t);
        return li;
      }));
    }
  }

  function renderHow(s) {
    $("s-rounds").textContent = String(s.totalRounds ?? 0);
    $("s-erased").textContent = String(s.erasedTimelines ?? 0);
    $("s-wins").textContent = String(s.wins);
    $("s-deja").textContent = String(s.dejaVu ?? 0);
    $("tab-count").textContent = String(s.erasedTimelines ?? 0);
  }

  // BOW's notebook: every loss is scribbled out until someone clicks it
  const revealed = new Set();
  const noteDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  async function loadReceipts() {
    try {
      const r = await (await fetch("/api/receipts", { cache: "no-store", signal: AbortSignal.timeout(8000) })).json();
      const ol = $("receipts");
      if (!r.receipts.length) {
        const li = document.createElement("li"); li.className = "nb-empty"; li.textContent = "nothing here. obviously.";
        ol.replaceChildren(li); return;
      }
      ol.replaceChildren(...r.receipts.map((x, i) => {
        const key = `${x.when}|${x.ticker}`;
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "spoiler";
        btn.style.setProperty("--tilt", `${(((i * 5) % 7) - 3) * 0.5}deg`);
        const coin = document.createElement("span"); coin.textContent = coinName(x.ticker);
        const loss = document.createElement("span"); loss.className = "l"; loss.textContent = x.lossPct == null ? "loss" : pctText(x.lossPct);
        const day = document.createElement("span"); day.className = "d"; day.textContent = noteDate.format(new Date(x.when));
        btn.append(coin, " ", loss, " ", day);
        const a = document.createElement("a");
        a.className = "nb-link"; a.textContent = "read it"; a.target = "_blank"; a.rel = "noopener noreferrer";
        if (typeof x.url === "string" && x.url.startsWith("https://github.com/")) a.href = x.url;
        const show = (on) => { btn.setAttribute("aria-expanded", String(on)); a.hidden = !on || !a.href; };
        show(revealed.has(key));
        btn.addEventListener("click", () => { revealed.add(key); show(true); });
        li.append(btn, a);
        return li;
      }));
    } catch { /* try again next time the tab opens */ }
  }

  // ================= rewind overlay =================
  function showRewind(on) {
    const el = $("rewind");
    if (on === !el.hidden) return;
    el.hidden = !on;
    clearInterval(clockTimer);
    if (on) {
      playRewindSfx();
      let t = Date.now();
      clockTimer = setInterval(() => { t -= 37000; $("rewind-clock").textContent = new Date(t).toISOString().slice(11, 19); }, 50);
    }
  }

  function render(s) {
    state = s;
    feel(s);
    renderLive(s);
    renderTrades(s);
    renderHow(s);

    const rewinding = s.mood === "rewind";
    showRewind(rewinding);
    if (wasRewinding && !rewinding) { playFrom(HOOK_AT); loadReceipts(); } // back from the rewind: "Bow to the undefeated"
    wasRewinding = rewinding;

    const top = s.events?.[0];
    if (top?.kind === "win") {
      const key = `${top.t}|${top.text}`;
      if (lastWinKey !== null && key !== lastWinKey) { playFrom(HOOK_AT); confetti(); }
      lastWinKey = key;
    } else if (lastWinKey === null) {
      lastWinKey = "";
    }
    firstRender = false;
  }

  async function poll() {
    try {
      // a request that hangs (the Sprite is mid-rewind) counts as a miss after 6 s
      const res = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(String(res.status));
      render(await res.json());
      misses = 0;
    } catch {
      misses += 1;
      if (misses >= 2) { showRewind(true); wasRewinding = true; } // the Sprite is restarting: that IS the rewind
    }
    setTimeout(poll, misses ? 1500 : 2000);
  }

  route();
  poll();
  setInterval(() => { if (!$("view-receipts").hidden) loadReceipts(); }, 30000);
})();
