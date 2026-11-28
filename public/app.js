// BOW's live app. Polls /api/state and renders with textContent only, so
// nothing from the market or the model can ever run as code here.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const POSES = {
    cocky: ["/img/bow_1_cocky.webp", "BOW, a small robot rapper with cable dreads, arms crossed and looking smug"],
    panic: ["/img/bow_2_panic.webp", "BOW panicking, red ring eyes, hands on his helmet"],
    denial: ["/img/bow_3_denial.webp", "BOW rolling his eyes and shrugging"],
    rewind: ["/img/bow_4_rewind.webp", "BOW with a rewind symbol glowing on his visor, fist up"],
  };
  const STATUS = {
    idle: "Waiting for the next top",
    scouting: "Scouting Solana for the top",
    holding: "Holding",
    erasing: "Erasing a loss",
  };
  const money = (n) => (n == null || !isFinite(n) ? "" :
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 }).format(n));
  const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const ago = (iso) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
  };

  let state = null;
  let lastBarAt = null;
  let seenEvents = new Set();
  let firstRender = true;
  let misses = 0;
  let clockTimer = null;
  let speakTimer = null;
  let voiceOn = false;

  // ---------- BOW's voice (the browser's own speech engine: free, no keys) ----------
  function pickVoice() {
    const vs = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    const en = vs.filter((v) => /^en/i.test(v.lang));
    return en.find((v) => /male|daniel|fred|guy|david|mark|google uk english male/i.test(v.name)) || en[0] || null;
  }
  function setSpeaking(on) {
    document.body.dataset.speaking = on ? "1" : "0";
    const a = $("anthem");
    a.volume = on ? 0.25 : 0.85; // duck the anthem under BOW's voice
  }
  function sayBar(text) {
    clearTimeout(speakTimer);
    if (voiceOn && window.speechSynthesis) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/\$/g, ""));
      const v = pickVoice();
      if (v) u.voice = v;
      u.pitch = 0.65;
      u.rate = 1.08;
      u.onstart = () => setSpeaking(true);
      u.onend = u.onerror = () => setSpeaking(false);
      speechSynthesis.speak(u);
      speakTimer = setTimeout(() => setSpeaking(false), 12000);
    } else {
      setSpeaking(true);
      speakTimer = setTimeout(() => setSpeaking(false), 3600);
    }
  }
  $("voice").addEventListener("click", () => {
    voiceOn = !voiceOn;
    $("voice").setAttribute("aria-pressed", String(voiceOn));
    $("voice").textContent = voiceOn ? "BOW's voice is on" : "Turn on BOW's voice";
    if (voiceOn && state?.lastBar) sayBar(state.lastBar);
    if (!voiceOn && window.speechSynthesis) { speechSynthesis.cancel(); setSpeaking(false); }
  });

  // ---------- the anthem ----------
  const anthem = $("anthem");
  anthem.volume = 0.85;
  $("play").addEventListener("click", () => {
    if (anthem.paused) anthem.play().catch(() => {}); else anthem.pause();
  });
  anthem.addEventListener("play", () => { $("play").setAttribute("aria-pressed", "true"); $("play").setAttribute("aria-label", "Pause the anthem"); });
  anthem.addEventListener("pause", () => { $("play").setAttribute("aria-pressed", "false"); $("play").setAttribute("aria-label", "Play the anthem"); });
  anthem.addEventListener("timeupdate", () => {
    $("progress").style.width = anthem.duration ? `${(anthem.currentTime / anthem.duration) * 100}%` : "0";
  });

  // ---------- chart ----------
  function drawChart() {
    const canvas = $("chart");
    const box = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(box.width * dpr);
    canvas.height = Math.round(box.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);
    const p = state?.position;
    $("chart-empty").hidden = !!(p && p.ticks && p.ticks.length);
    if (!p || !p.ticks || !p.ticks.length) return;

    const W = box.width, H = box.height, padL = 8, padR = 74, padT = 14, padB = 22;
    const ticks = p.ticks;
    const t0 = ticks[0].t;
    const tEnd = Math.max(ticks[ticks.length - 1].t, t0 + (state.holdSeconds || 120) * 1000);
    const vals = ticks.map((k) => k.p).concat([p.entry, p.panicAt]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || hi * 0.02) * 0.18;
    lo -= pad; hi += pad;
    const x = (t) => padL + ((t - t0) / (tEnd - t0)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

    // panic zone wash under the panic line
    ctx.fillStyle = "rgba(239, 59, 93, 0.06)";
    ctx.fillRect(padL, y(p.panicAt), W - padL - padR, H - padB - y(p.panicAt));

    const hline = (v, color, label) => {
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(W - padR, y(v)); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = color; ctx.font = "600 12px " + css("--text");
      ctx.fillText(label, W - padR + 6, y(v) + 4);
      ctx.restore();
    };
    hline(p.entry, css("--orchid"), "the top");
    hline(p.panicAt, css("--panic"), "panic");

    // price area + line
    const up = p.last >= p.entry;
    const lineColor = up ? css("--cyan-deep") : css("--panic");
    const grad = ctx.createLinearGradient(0, padT, 0, H - padB);
    grad.addColorStop(0, up ? "rgba(63, 214, 232, 0.28)" : "rgba(239, 59, 93, 0.18)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.beginPath();
    ticks.forEach((k, i) => (i ? ctx.lineTo(x(k.t), y(k.p)) : ctx.moveTo(x(k.t), y(k.p))));
    ctx.lineTo(x(ticks[ticks.length - 1].t), H - padB);
    ctx.lineTo(x(t0), H - padB);
    ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    ticks.forEach((k, i) => (i ? ctx.lineTo(x(k.t), y(k.p)) : ctx.moveTo(x(k.t), y(k.p))));
    ctx.strokeStyle = lineColor; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.stroke();

    // latest price dot
    const lastK = ticks[ticks.length - 1];
    ctx.beginPath(); ctx.arc(x(lastK.t), y(lastK.p), 6, 0, Math.PI * 2);
    ctx.fillStyle = css("--white"); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = lineColor; ctx.stroke();

    // time axis: seconds since buying
    ctx.fillStyle = css("--ink-soft"); ctx.font = "12px " + css("--text");
    const secs = Math.round((tEnd - t0) / 1000);
    for (let s = 0; s <= secs; s += 30) ctx.fillText(`${s}s`, x(t0 + s * 1000) - 6, H - 4);
  }
  window.addEventListener("resize", drawChart);

  // ---------- feed ----------
  function renderFeed(events) {
    const list = $("feed");
    if (!events.length) {
      const li = document.createElement("li");
      li.className = "feed-empty";
      li.textContent = "Nothing yet. BOW's next trade will show up here.";
      list.replaceChildren(li);
      return;
    }
    const now = new Set();
    list.replaceChildren(...events.map((e) => {
      const key = `${e.t}|${e.text}`;
      now.add(key);
      const li = document.createElement("li");
      li.className = `k-${e.kind}${!firstRender && !seenEvents.has(key) ? " new" : ""}`;
      const span = document.createElement("span");
      span.textContent = e.text;
      const time = document.createElement("time");
      time.dateTime = e.t;
      time.textContent = ago(e.t);
      li.append(span, time);
      return li;
    }));
    seenEvents = now; // rows that vanished after a rewind are simply gone
  }

  // ---------- rewind overlay ----------
  function showRewind(on) {
    const el = $("rewind");
    if (on === !el.hidden) return;
    el.hidden = !on;
    clearInterval(clockTimer);
    if (on) {
      let t = Date.now();
      clockTimer = setInterval(() => { t -= 37000; $("rewind-clock").textContent = new Date(t).toISOString().slice(11, 19); }, 50);
    }
  }

  // ---------- render everything ----------
  function render(s) {
    state = s;
    document.body.dataset.mood = s.mood;
    document.body.dataset.phase = s.phase;
    const [src, alt] = POSES[s.mood] || POSES.cocky;
    const img = $("pose");
    if (!img.src.endsWith(src)) { img.src = src; img.alt = alt; }

    $("bar").textContent = s.lastBar || "";
    if (s.lastBarAt && s.lastBarAt !== lastBarAt) {
      if (lastBarAt !== null) sayBar(s.lastBar);
      lastBarAt = s.lastBarAt;
    }

    const st = $("status");
    st.dataset.state = s.phase;
    $("status-text").textContent = s.phase === "holding" && s.position ? `Holding $${s.position.ticker}` : (STATUS[s.phase] || "Live");

    $("wins").textContent = String(s.wins);
    $("bankroll").textContent = usd0.format(s.bankrollUsd);

    const p = s.position;
    $("c-ticker").textContent = p ? `$${p.ticker}` : "No trade right now";
    $("c-price").textContent = p ? money(p.last) : "";
    const pnl = p ? Number(p.pnlPct) || 0 : null;
    $("c-pnl").textContent = p ? `${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%` : "";
    $("c-pnl").className = `pnl ${pnl == null ? "" : pnl >= 0 ? "up" : "down"}`;
    const held = p ? (Date.now() - new Date(p.openedAt).getTime()) / 1000 : 0;
    $("hold-bar").style.width = p ? `${Math.min(100, (held / (s.holdSeconds || 120)) * 100)}%` : "0";
    drawChart();

    renderFeed(s.events || []);
    $("s-rounds").textContent = String(s.totalRounds ?? 0);
    $("s-erased").textContent = String(s.erasedTimelines ?? 0);
    $("s-wins").textContent = String(s.wins);
    if (typeof s.truthUrl === "string" && s.truthUrl.startsWith("https://github.com/")) $("truth").href = s.truthUrl;
    document.querySelector(".player").hidden = !s.hasAnthem;

    showRewind(s.mood === "rewind");
    firstRender = false;
  }

  async function poll() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      render(await res.json());
      misses = 0;
    } catch {
      misses += 1;
      if (misses >= 2) { // the Sprite is restarting after a restore: that IS the rewind
        showRewind(true);
        $("status").dataset.state = "erasing";
        $("status-text").textContent = "Rewinding time";
      }
    }
    setTimeout(poll, misses ? 1500 : 2000);
  }
  poll();
})();
