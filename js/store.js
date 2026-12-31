/* ==========================================================================
   信州ドローン宅配便 - スーパー用 受注・発射・配送状況モニター (js/store.js)
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    ORDERS: "nagano_drone_orders_v1",
    USED_TOKENS: "nagano_drone_used_tokens_v1",
    SOUND_MUTED: "nagano_drone_sound_muted_v1"
  };

  // Test mode: drone arrives automatically right after launch (~2 seconds)
  const TEST_FLIGHT_DURATION_MS = 2000;

  const state = {
    db: null,
    selectedStoreId: "ALL", // "ALL" or "SM01".."SM04"
    statusFilter: "all", // "all" | "pending" | "active" | "completed"
    isMuted: false,
    audioCtx: null,
    knownOrderIds: new Set(),
    flightTimerId: null
  };

  const els = {
    globalError: document.getElementById("global-error"),
    storeSelector: document.getElementById("store-selector"),
    storeMetaText: document.getElementById("store-meta-text"),
    btnSoundToggle: document.getElementById("btn-sound-toggle"),

    countPending: document.getElementById("count-pending"),
    countDelivering: document.getElementById("count-delivering"),
    countStored: document.getElementById("count-stored"),
    countCompleted: document.getElementById("count-completed"),
    kpiCards: Array.from(document.querySelectorAll(".kpi-card")),

    filterBtns: Array.from(document.querySelectorAll("#status-filter-bar .cat-pill")),
    btnCreateTestOrder: document.getElementById("btn-create-test-order"),
    btnClearCompleted: document.getElementById("btn-clear-completed"),

    ordersList: document.getElementById("store-orders-list"),
    toastContainer: document.getElementById("toast-container")
  };

  /* --------------------------------------------------------------------------
     Utilities
     -------------------------------------------------------------------------- */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatYen(amount) {
    return `${Number(amount || 0).toLocaleString("ja-JP")}円`;
  }

  function formatWeight(grams) {
    return `${Number(grams || 0).toLocaleString("ja-JP")} g`;
  }

  function formatTimeOnly(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    } catch {
      return "";
    }
  }

  function formatDateTime(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleString("ja-JP", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return "";
    }
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  function showGlobalError(message) {
    els.globalError.innerHTML = `<span class="alert-icon" aria-hidden="true">⚠️</span><div>${escapeHtml(message)}</div>`;
    els.globalError.hidden = false;
  }

  /* --------------------------------------------------------------------------
     Web Audio Notifications
     -------------------------------------------------------------------------- */
  function getAudioContext() {
    if (state.isMuted) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!state.audioCtx) {
      state.audioCtx = new AudioCtx();
    }
    if (state.audioCtx.state === "suspended") {
      state.audioCtx.resume().catch(() => {});
    }
    return state.audioCtx;
  }

  function playNotes(notes, type = "triangle") {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      notes.forEach(({ freq, start, duration, gain = 0.14 }) => {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + start);
        amp.gain.setValueAtTime(0.0001, now + start);
        amp.gain.exponentialRampToValueAtTime(gain, now + start + 0.02);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
        osc.connect(amp);
        amp.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + duration + 0.02);
      });
    } catch (err) {
      console.warn("Audio skipped:", err);
    }
  }

  function playNewOrderChime() {
    playNotes([
      { freq: 659.25, start: 0.0, duration: 0.16, gain: 0.15 },
      { freq: 880.0, start: 0.14, duration: 0.24, gain: 0.16 }
    ]);
  }

  function playLaunchSound() {
    playNotes(
      [
        { freq: 392.0, start: 0.0, duration: 0.14, gain: 0.15 },
        { freq: 523.25, start: 0.1, duration: 0.16, gain: 0.16 },
        { freq: 659.25, start: 0.2, duration: 0.24, gain: 0.16 }
      ],
      "sine"
    );
  }

  function playArrivalSound() {
    playNotes([
      { freq: 587.33, start: 0.0, duration: 0.18, gain: 0.15 },
      { freq: 783.99, start: 0.12, duration: 0.2, gain: 0.16 },
      { freq: 1046.5, start: 0.24, duration: 0.32, gain: 0.16 }
    ]);
  }

  function loadSoundPref() {
    try {
      state.isMuted = localStorage.getItem(STORAGE_KEYS.SOUND_MUTED) === "true";
    } catch {
      state.isMuted = false;
    }
    updateSoundToggleUI();
  }

  function toggleSound() {
    state.isMuted = !state.isMuted;
    try {
      localStorage.setItem(STORAGE_KEYS.SOUND_MUTED, String(state.isMuted));
    } catch {
      // ignore
    }
    updateSoundToggleUI();
    showToast(state.isMuted ? "通知音をミュートにしました" : "通知音をONにしました");
  }

  function updateSoundToggleUI() {
    els.btnSoundToggle.textContent = state.isMuted ? "🔇 ミュート中" : "🔊 通知音 ON";
    els.btnSoundToggle.setAttribute("aria-pressed", String(state.isMuted));
  }

  /* --------------------------------------------------------------------------
     LocalStorage & Order Status Synchronization
     -------------------------------------------------------------------------- */
  function loadOrders() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ORDERS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveOrders(orders) {
    try {
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
    } catch (err) {
      console.error("Failed to save orders:", err);
    }
  }

  function loadUsedTokens() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USED_TOKENS);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function getEffectiveStatus(order, usedTokens) {
    if (order.status === "completed" || usedTokens[order.tk]) {
      return "completed";
    }
    if (order.status === "stored") return "stored";
    if (order.status === "delivering") return "delivering";
    return "pending";
  }

  /**
   * Automatically completes any in-flight test drones whose ETA has elapsed.
   * Returns newly arrived orders so we can notify the user.
   */
  function syncArrivedFlights() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    const now = Date.now();
    let changed = false;
    const newlyArrived = [];

    const updated = orders.map((order) => {
      if (order.status === "delivering" && !usedTokens[order.tk]) {
        const etaMs = order.etaAt ? new Date(order.etaAt).getTime() : 0;
        if (etaMs > 0 && now >= etaMs) {
          changed = true;
          const arrivedOrder = {
            ...order,
            status: "stored",
            arrivedAt: new Date(now).toISOString()
          };
          newlyArrived.push(arrivedOrder);
          return arrivedOrder;
        }
      }
      return order;
    });

    if (changed) {
      saveOrders(updated);
    }
    return { orders: changed ? updated : orders, newlyArrived };
  }

  function ensureFlightTickerRunning(orders) {
    const hasFlying = orders.some(
      (o) => o.status === "delivering" && o.etaAt
    );

    if (hasFlying && !state.flightTimerId) {
      state.flightTimerId = setInterval(() => {
        const { orders: latest, newlyArrived } = syncArrivedFlights();
        if (newlyArrived.length > 0) {
          playArrivalSound();
          newlyArrived.forEach((ord) => {
            showToast(`✅ ドローンが「${ord.lockerName}（Box #${ord.box}）」に到着・格納しました！`);
          });
        }
        renderAll(latest);
        const stillFlying = latest.some((o) => o.status === "delivering" && o.etaAt);
        if (!stillFlying) {
          clearInterval(state.flightTimerId);
          state.flightTimerId = null;
        }
      }, 150);
    } else if (!hasFlying && state.flightTimerId) {
      clearInterval(state.flightTimerId);
      state.flightTimerId = null;
    }
  }

  /* --------------------------------------------------------------------------
     Store Actions: Launch Drone & Generate Test Order
     -------------------------------------------------------------------------- */
  function launchDroneForOrder(orderId) {
    getAudioContext();
    const orders = loadOrders();
    const nowMs = Date.now();
    let targetOrder = null;

    const updated = orders.map((order) => {
      if (order.oid === orderId) {
        targetOrder = {
          ...order,
          status: "delivering",
          launchedAt: new Date(nowMs).toISOString(),
          etaAt: new Date(nowMs + TEST_FLIGHT_DURATION_MS).toISOString()
        };
        return targetOrder;
      }
      return order;
    });

    if (!targetOrder) return;

    saveOrders(updated);
    playLaunchSound();
    showToast(
      `🚁 ${targetOrder.lockerName}（Box #${targetOrder.box}）へドローンを発射しました！（約2秒で到着）`
    );
    renderAll(updated);
    ensureFlightTickerRunning(updated);
  }

  function createSampleTestOrder() {
    if (!state.db) return;
    getAudioContext();

    const sm =
      state.selectedStoreId !== "ALL"
        ? state.db.supermarkets.find((s) => s.id === state.selectedStoreId)
        : state.db.supermarkets[0];
    if (!sm) return;

    const compatibleLockers = state.db.lockers.filter((l) =>
      l.availableSupermarketIds.includes(sm.id)
    );
    const locker = compatibleLockers[0] || state.db.lockers[0];

    const storeProducts = state.db.products.filter(
      (p) => p.supermarketId === sm.id && p.inStock
    );
    const picked = storeProducts.slice(0, 2).map((p) => ({
      id: p.id,
      name: p.name,
      price: p.price,
      weightG: p.weightG,
      emoji: p.emoji,
      qty: 1
    }));

    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    const occupiedBoxes = new Set(
      orders
        .filter((o) => o.lid === locker.id && o.status !== "completed" && !usedTokens[o.tk])
        .map((o) => Number(o.box))
    );

    let box = 1;
    const boxCount = locker.boxCount || 6;
    for (let b = 1; b <= boxCount; b += 1) {
      if (!occupiedBoxes.has(b)) {
        box = b;
        break;
      }
    }

    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const oid = `NGN-${y}${m}${d}-${Math.floor(1000 + Math.random() * 9000)}`;
    const pin = String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let tk = "";
    for (let i = 0; i < 10; i += 1) {
      tk += chars[Math.floor(Math.random() * chars.length)];
    }

    const subtotal = picked.reduce((sum, i) => sum + i.price * i.qty, 0);
    const totalWeightG = picked.reduce((sum, i) => sum + i.weightG * i.qty, 0);
    const cnt = picked.reduce((sum, i) => sum + i.qty, 0);

    const newOrder = {
      oid,
      lid: locker.id,
      lockerName: locker.name,
      lockerAddress: locker.address,
      box,
      sm: sm.name,
      smId: sm.id,
      cnt,
      pin,
      tk,
      items: picked,
      subtotal,
      deliveryFee: sm.deliveryFee,
      totalPrice: subtotal + sm.deliveryFee,
      totalWeightG,
      status: "pending",
      createdAt: now.toISOString()
    };

    orders.unshift(newOrder);
    saveOrders(orders);
    state.knownOrderIds.add(newOrder.oid);
    playNewOrderChime();
    showToast(`🔔 テスト注文（${sm.name} → ${locker.name} Box #${box}）を受信しました`);
    renderAll(orders);
  }

  function clearCompletedOrders() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    const remaining = orders.filter((o) => getEffectiveStatus(o, usedTokens) !== "completed");
    if (remaining.length === orders.length) return;
    if (!window.confirm("受取完了済みの注文をリストから削除しますか？")) return;
    saveOrders(remaining);
    renderAll(remaining);
    showToast("受取完了済みの注文を整理しました");
  }

  /* --------------------------------------------------------------------------
     Rendering
     -------------------------------------------------------------------------- */
  function renderStoreSelector() {
    if (!state.db) return;
    els.storeSelector.innerHTML = "";

    const allOpt = document.createElement("option");
    allOpt.value = "ALL";
    allOpt.textContent = "すべてのスーパー（全店舗モニター）";
    if (state.selectedStoreId === "ALL") allOpt.selected = true;
    els.storeSelector.appendChild(allOpt);

    state.db.supermarkets.forEach((sm) => {
      const opt = document.createElement("option");
      opt.value = sm.id;
      opt.textContent = `${sm.id}: ${sm.name}（${sm.area}）`;
      if (state.selectedStoreId === sm.id) opt.selected = true;
      els.storeSelector.appendChild(opt);
    });
  }

  function getStoreFilteredOrders(allOrders) {
    if (state.selectedStoreId === "ALL") return allOrders;
    return allOrders.filter((o) => o.smId === state.selectedStoreId);
  }

  function renderFilterUI() {
    els.filterBtns.forEach((btn) => {
      const active = btn.dataset.filter === state.statusFilter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    els.kpiCards.forEach((card) => {
      card.classList.toggle("is-active", card.dataset.filter === state.statusFilter);
    });
  }

  function buildStatusBadge(effStatus) {
    if (effStatus === "pending") {
      return { label: "📥 注文受付・積み込み待ち", className: "badge-amber" };
    }
    if (effStatus === "delivering") {
      return { label: "🚁 ドローン飛行中", className: "badge-sky" };
    }
    if (effStatus === "stored") {
      return { label: "📦 ロッカー到着・格納済", className: "badge-green" };
    }
    return { label: "✅ お客様受取完了", className: "badge-gray" };
  }

  function calculateFlightProgress(order) {
    if (!order.launchedAt || !order.etaAt) return 50;
    const start = new Date(order.launchedAt).getTime();
    const end = new Date(order.etaAt).getTime();
    const now = Date.now();
    if (end <= start) return 100;
    const ratio = (now - start) / (end - start);
    return Math.max(5, Math.min(100, Math.round(ratio * 100)));
  }

  function renderTimelineHtml(order, effStatus) {
    const stepRank = { pending: 1, delivering: 2, stored: 3, completed: 4 }[effStatus] || 1;
    const steps = [
      { rank: 1, icon: "📥", label: "注文受付", time: formatTimeOnly(order.createdAt), extra: "" },
      { rank: 2, icon: "🚁", label: "ドローン飛行", time: formatTimeOnly(order.launchedAt), extra: "is-flying" },
      { rank: 3, icon: "📦", label: "ロッカー格納", time: formatTimeOnly(order.arrivedAt), extra: "is-stored" },
      { rank: 4, icon: "✅", label: "受取完了", time: formatTimeOnly(order.completedAt), extra: "" }
    ];

    return `
      <div class="delivery-timeline tabular-nums" aria-label="配送状況ステップ">
        ${steps
          .map((s) => {
            let cls = "timeline-step";
            if (s.rank < stepRank || (stepRank === 4 && s.rank === 4)) {
              cls += " is-done";
            } else if (s.rank === stepRank) {
              cls += ` is-current ${s.extra}`;
            }
            return `
              <div class="${cls}">
                <span class="timeline-icon" aria-hidden="true">${s.icon}</span>
                <span>${s.label}</span>
                <span class="timeline-time">${escapeHtml(s.time || (s.rank === stepRank ? "進行中" : "待機"))}</span>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderAll(providedOrders) {
    const allOrders = providedOrders || loadOrders();
    const usedTokens = loadUsedTokens();
    const storeOrders = getStoreFilteredOrders(allOrders);

    let pendingCount = 0;
    let deliveringCount = 0;
    let storedCount = 0;
    let completedCount = 0;

    storeOrders.forEach((o) => {
      const s = getEffectiveStatus(o, usedTokens);
      if (s === "pending") pendingCount += 1;
      else if (s === "delivering") deliveringCount += 1;
      else if (s === "stored") storedCount += 1;
      else completedCount += 1;
    });

    els.countPending.textContent = String(pendingCount);
    els.countDelivering.textContent = String(deliveringCount);
    els.countStored.textContent = String(storedCount);
    els.countCompleted.textContent = String(completedCount);
    els.btnClearCompleted.hidden = completedCount === 0;

    renderFilterUI();

    const filtered = storeOrders.filter((o) => {
      const s = getEffectiveStatus(o, usedTokens);
      if (state.statusFilter === "all") return true;
      if (state.statusFilter === "pending") return s === "pending";
      if (state.statusFilter === "active") return s === "delivering" || s === "stored";
      if (state.statusFilter === "completed") return s === "completed";
      return true;
    });

    if (filtered.length === 0) {
      els.ordersList.innerHTML = `
        <div class="empty-card">
          <div class="empty-icon" aria-hidden="true">🏪</div>
          <p style="margin:0 0 0.3rem;"><strong>表示する注文はありません</strong></p>
          <p style="margin:0; font-size:0.86rem; color:var(--text-muted);">「注文画面」から注文を行うか、上の「🧪 テスト注文を追加」ボタンで受注〜発射〜到着の流れをテストできます。</p>
          <div style="margin-top: 1rem;">
            <a class="btn btn-primary btn-sm" href="./index.html">🛒 ユーザー注文画面を開く</a>
          </div>
        </div>
      `;
      return;
    }

    els.ordersList.innerHTML = "";

    filtered.forEach((order) => {
      const effStatus = getEffectiveStatus(order, usedTokens);
      const badge = buildStatusBadge(effStatus);
      const items = Array.isArray(order.items) ? order.items : [];
      const flightPct = effStatus === "delivering" ? calculateFlightProgress(order) : 0;
      const boxLabel = `BOX ${String(order.box).padStart(2, "0")}`;

      const card = document.createElement("article");
      card.className = `store-order-card status-${effStatus}`;
      card.dataset.oid = order.oid;

      card.innerHTML = `
        <div class="store-order-head">
          <span class="badge ${badge.className}">${badge.label}</span>
          <span class="badge badge-gray">🏪 ${escapeHtml(order.sm)}</span>
          <span style="font-size:0.82rem; color:var(--text-muted); margin-left:auto;" class="tabular-nums">
            注文ID: <strong>${escapeHtml(order.oid)}</strong> · ${escapeHtml(formatDateTime(order.createdAt))}
          </span>
        </div>

        <div class="store-route-banner tabular-nums">
          <div>
            <div class="route-main">📍 配送先：${escapeHtml(order.lockerName)}（${escapeHtml(order.lid)}）</div>
            <div class="route-sub">合計 ${order.cnt}点 · 総重量 ${formatWeight(order.totalWeightG)} · 合計 ${formatYen(order.totalPrice)}</div>
          </div>
          <span class="badge badge-green">${boxLabel}</span>
        </div>

        <div class="packing-box">
          <p class="packing-title">📦 積み込み商品リスト</p>
          <ul class="packing-items tabular-nums">
            ${
              items.length > 0
                ? items
                    .map(
                      (item) => `
                        <li class="packing-item">
                          <span>${escapeHtml(item.emoji || "📦")} ${escapeHtml(item.name)} × <strong>${item.qty}</strong></span>
                          <span class="packing-meta">${formatWeight((item.weightG || 0) * item.qty)} · ${formatYen((item.price || 0) * item.qty)}</span>
                        </li>
                      `
                    )
                    .join("")
                : `<li class="packing-item"><span>商品点数：${order.cnt}点</span></li>`
            }
          </ul>
        </div>

        ${renderTimelineHtml(order, effStatus)}

        ${
          effStatus === "delivering"
            ? `
              <div class="flight-live-box tabular-nums" aria-live="polite">
                <div class="flight-live-head">
                  <span>🚁 ${escapeHtml(order.lockerName)} へテスト飛行中…</span>
                  <span>${flightPct}%</span>
                </div>
                <div class="flight-track">
                  <div class="flight-fill" style="width: ${flightPct}%;"></div>
                </div>
              </div>
            `
            : ""
        }

        <div class="store-order-actions ${effStatus !== "pending" ? "is-row" : ""}">
          ${
            effStatus === "pending"
              ? `<button type="button" class="btn btn-primary btn-lg btn-block btn-launch-drone">
                  📦 積み荷作業終了・🚁 ドローン発射
                </button>`
              : ""
          }
          ${
            effStatus === "delivering"
              ? `<button type="button" class="btn btn-secondary btn-block" disabled>
                  🚁 飛行中…（テスト設定：まもなく自動到着・格納されます）
                </button>`
              : ""
          }
          ${
            effStatus === "stored"
              ? `<span style="font-weight:700; color:var(--brand-text);">
                  ✅ ロッカー ${boxLabel} に格納完了（お客様のQR開錠待ち）
                </span>
                <a class="btn btn-primary btn-sm" href="./locker.html?locker=${encodeURIComponent(order.lid)}">
                  📦 ロッカー端末で確認 →
                </a>`
              : ""
          }
          ${
            effStatus === "completed"
              ? `<span style="font-weight:700; color:var(--text-sub);">
                  🎉 お客様のお受け取りが完了しました（${boxLabel} 空き）
                </span>`
              : ""
          }
        </div>
      `;

      const launchBtn = card.querySelector(".btn-launch-drone");
      if (launchBtn) {
        launchBtn.addEventListener("click", () => launchDroneForOrder(order.oid));
      }

      els.ordersList.appendChild(card);
    });
  }

  /* --------------------------------------------------------------------------
     Incoming Order Detection & Event Listeners
     -------------------------------------------------------------------------- */
  function handleExternalOrderUpdate() {
    const { orders } = syncArrivedFlights();
    let newIncomingCount = 0;

    orders.forEach((o) => {
      if (!state.knownOrderIds.has(o.oid)) {
        state.knownOrderIds.add(o.oid);
        if (o.status === "pending") {
          newIncomingCount += 1;
        }
      }
    });

    if (newIncomingCount > 0) {
      playNewOrderChime();
      showToast(`🔔 新しい注文が ${newIncomingCount}件 入りました！`);
    }

    renderAll(orders);
    ensureFlightTickerRunning(orders);
  }

  function bindEvents() {
    els.storeSelector.addEventListener("change", () => {
      state.selectedStoreId = els.storeSelector.value;
      renderAll();
    });

    els.btnSoundToggle.addEventListener("click", toggleSound);

    els.filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.statusFilter = btn.dataset.filter;
        renderAll();
      });
    });

    els.kpiCards.forEach((card) => {
      card.addEventListener("click", () => {
        const target = card.dataset.filter;
        state.statusFilter = state.statusFilter === target ? "all" : target;
        renderAll();
      });
    });

    els.btnCreateTestOrder.addEventListener("click", createSampleTestOrder);
    els.btnClearCompleted.addEventListener("click", clearCompletedOrders);

    window.addEventListener("storage", handleExternalOrderUpdate);
  }

  async function init() {
    loadSoundPref();
    bindEvents();

    try {
      const response = await fetch("./data/db.json");
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.db = await response.json();

      const params = new URLSearchParams(window.location.search);
      const requestedStore = params.get("store");
      if (
        requestedStore &&
        state.db.supermarkets.some((s) => s.id === requestedStore)
      ) {
        state.selectedStoreId = requestedStore;
      }

      renderStoreSelector();

      const { orders } = syncArrivedFlights();
      orders.forEach((o) => state.knownOrderIds.add(o.oid));
      renderAll(orders);
      ensureFlightTickerRunning(orders);
    } catch (err) {
      console.error("Failed to load ./data/db.json:", err);
      showGlobalError(
        "データベース（./data/db.json）の読み込みに失敗しました。ローカルサーバーまたはGitHub Pages経由でアクセスしてください。"
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
