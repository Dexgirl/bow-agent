// BOW's live page. Polls /api/state and renders it with textContent only,
// so nothing from the market or the model can ever run as code here.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const POSES = {
    cocky: ["/img/bow_1_cocky.webp", "BOW, a small robot rapper with cable dreads, arms crossed and looking smug"],
    panic: ["/img/bow_2_panic.webp", "BOW panicking, red ring eyes, hands on his helmet"],
    denial: ["/img/bow_3_denial.webp", "BOW rolling his eyes and shrugging"],
    rewind: ["/img/bow_4_rewind.webp", "BOW with a rewind symbol glowing on his visor, fist up"],
  };
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 });
  let lastBar = null;
  let speakTimer = null;
  let misses = 0;
  let clockTimer = null;

  function setPose(mood) {
    const [src, alt] = POSES[mood] || POSES.cocky;
    const img = $("pose");
    if (!img.src.endsWith(src)) { img.src = src; img.alt = alt; }
  }

  function speak() {
    document.body.dataset.speaking = "1";
    clearTimeout(speakTimer);
    speakTimer = setTimeout(() => { document.body.dataset.speaking = "0"; }, 3600);
  }

  function showRewind(on) {
    const el = $("rewind");
    if (on === !el.hidden) return;
    el.hidden = !on;
    clearInterval(clockTimer);
    if (on) {
      let t = Date.now();
      clockTimer = setInterval(() => {
        t -= 37000; // time running backwards, fast
        $("rewind-clock").textContent = new Date(t).toISOString().slice(11, 19);
      }, 50);
    }
  }

  function render(s) {
    document.body.dataset.mood = s.mood;
    document.body.dataset.phase = s.phase;
    setPose(s.mood);

    if (s.lastBar && s.lastBar !== lastBar) {
      $("bar").textContent = s.lastBar;
      if (lastBar !== null) speak();
      lastBar = s.lastBar;
    }

    const p = s.position;
    $("trade").hidden = !p;
    $("scouting").hidden = !!p;
    $("scouting").textContent = s.phase === "scouting" ? "Scouting the hardest pump on Solana." : "Waiting for the next top to buy.";
    if (p) {
      $("t-ticker").textContent = `$${p.ticker}`;
      $("t-entry").textContent = money.format(p.entry);
      $("t-last").textContent = money.format(p.last);
      const pnl = Number(p.pnlPct) || 0;
      $("t-pnl").textContent = `${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`;
      $("t-pnl").className = pnl >= 0 ? "up" : "down";
    }

    $("wins").textContent = String(s.wins);
    const hist = $("history");
    hist.replaceChildren(...(s.history || []).slice(0, 6).map((h) => {
      const li = document.createElement("li");
      const b = document.createElement("strong");
      b.textContent = `$${h.ticker}`;
      li.append(b, ` +${Number(h.pnlPct).toFixed(1)}%`);
      return li;
    }));

    $("erased").textContent = String(s.erasedTimelines ?? 0);
    if (typeof s.truthUrl === "string" && s.truthUrl.startsWith("https://github.com/")) $("truth").href = s.truthUrl;
    $("anthem").hidden = !s.hasAnthem;

    showRewind(s.mood === "rewind");
  }

  async function poll() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      render(await res.json());
      misses = 0;
    } catch {
      // the Sprite is restarting after a restore: that IS the rewind
      misses += 1;
      if (misses >= 2) showRewind(true);
    }
    setTimeout(poll, misses ? 1500 : 2000);
  }

  $("anthem").addEventListener("click", () => {
    const a = $("anthem-audio");
    const btn = $("anthem");
    if (a.paused) {
      a.play().then(() => { btn.setAttribute("aria-pressed", "true"); btn.textContent = "Pause the anthem"; speak(); }).catch(() => {});
    } else {
      a.pause();
      btn.setAttribute("aria-pressed", "false");
      btn.textContent = "Play the anthem";
    }
  });
  $("anthem-audio").addEventListener("ended", () => {
    $("anthem").setAttribute("aria-pressed", "false");
    $("anthem").textContent = "Play the anthem";
  });

  poll();
})();
