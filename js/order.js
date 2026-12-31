/* ==========================================================================
   信州ドローン宅配便 - ユーザー注文＆QRコード発行ロジック (js/order.js)
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    ORDERS: "nagano_drone_orders_v1",
    USED_TOKENS: "nagano_drone_used_tokens_v1"
  };

  const DEFAULT_MAX_PAYLOAD_G = 5000;

  // Application State
  const state = {
    db: null,
    maxPayloadG: DEFAULT_MAX_PAYLOAD_G,
    currentTab: "new", // "new" | "history"
    currentStep: 1, // 1..4
    selectedLockerId: null,
    selectedSupermarketId: null,
    selectedCategory: "すべて",
    cart: {}, // { [productId]: qty }
    latestOrder: null,
    modalOrder: null
  };

  // DOM References
  const els = {
    globalError: document.getElementById("global-error"),
    tabNewOrder: document.getElementById("tab-new-order"),
    tabHistory: document.getElementById("tab-history"),
    historyCountPill: document.getElementById("history-count-pill"),
    viewOrderFlow: document.getElementById("view-order-flow"),
    viewHistory: document.getElementById("view-history"),

    stepperBtns: [
      document.getElementById("stepper-1"),
      document.getElementById("stepper-2"),
      document.getElementById("stepper-3"),
      document.getElementById("stepper-4")
    ],
    stepSections: [
      document.getElementById("step-1"),
      document.getElementById("step-2"),
      document.getElementById("step-3"),
      document.getElementById("step-4")
    ],

    lockerList: document.getElementById("locker-list"),
    step2LockerLabel: document.getElementById("step2-locker-label"),
    btnBackToStep1: document.getElementById("btn-back-to-step1"),
    supermarketList: document.getElementById("supermarket-list"),

    step3ContextLabel: document.getElementById("step3-context-label"),
    btnBackToStep2: document.getElementById("btn-back-to-step2"),
    payloadCard: document.getElementById("payload-card"),
    payloadNumbers: document.getElementById("payload-numbers"),
    payloadProgressbar: document.getElementById("payload-progressbar"),
    payloadFill: document.getElementById("payload-fill"),
    payloadWarning: document.getElementById("payload-warning"),
    categoryBar: document.getElementById("category-bar"),
    productGrid: document.getElementById("product-grid"),

    cartItemCount: document.getElementById("cart-item-count"),
    btnClearCart: document.getElementById("btn-clear-cart"),
    cartItemsList: document.getElementById("cart-items-list"),
    cartSubtotal: document.getElementById("cart-subtotal"),
    cartDeliveryFee: document.getElementById("cart-delivery-fee"),
    cartGrandTotal: document.getElementById("cart-grand-total"),
    btnConfirmOrder: document.getElementById("btn-confirm-order"),

    qrBoxNumber: document.getElementById("qr-box-number"),
    qrPinCode: document.getElementById("qr-pin-code"),
    orderQrCanvas: document.getElementById("order-qr-canvas"),
    btnDownloadQr: document.getElementById("btn-download-qr"),
    btnCopyQrText: document.getElementById("btn-copy-qr-text"),
    qrOrderId: document.getElementById("qr-order-id"),
    qrLockerInfo: document.getElementById("qr-locker-info"),
    qrSupermarketName: document.getElementById("qr-supermarket-name"),
    qrItemsSummary: document.getElementById("qr-items-summary"),
    qrTotalSummary: document.getElementById("qr-total-summary"),
    btnGoStoreTest: document.getElementById("btn-go-store-test"),
    btnGoLockerTest: document.getElementById("btn-go-locker-test"),
    btnStartNewOrder: document.getElementById("btn-start-new-order"),

    historyList: document.getElementById("history-list"),
    btnClearHistory: document.getElementById("btn-clear-history"),

    historyQrModal: document.getElementById("history-qr-modal"),
    modalHistoryBox: document.getElementById("modal-history-box"),
    modalHistoryLocker: document.getElementById("modal-history-locker"),
    historyQrCanvas: document.getElementById("history-qr-canvas"),
    modalHistoryPin: document.getElementById("modal-history-pin"),
    modalHistoryOid: document.getElementById("modal-history-oid"),
    modalHistorySm: document.getElementById("modal-history-sm"),
    modalHistorySummary: document.getElementById("modal-history-summary"),
    btnModalDownloadQr: document.getElementById("btn-modal-download-qr"),
    btnModalCopyQr: document.getElementById("btn-modal-copy-qr"),
    btnModalGoLocker: document.getElementById("btn-modal-go-locker"),
    btnCloseHistoryModal: document.getElementById("btn-close-history-modal"),

    toastContainer: document.getElementById("toast-container")
  };

  /* --------------------------------------------------------------------------
     Utilities
     -------------------------------------------------------------------------- */
  function formatYen(amount) {
    return `${Number(amount).toLocaleString("ja-JP")}円`;
  }

  function formatWeight(grams) {
    return `${Number(grams).toLocaleString("ja-JP")} g`;
  }

  function formatPin(pin) {
    const str = String(pin || "").padStart(6, "0");
    return `${str.slice(0, 3)} ${str.slice(3, 6)}`;
  }

  function formatDateTime(isoString) {
    try {
      const d = new Date(isoString);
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

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 2800);
  }

  function showGlobalError(message) {
    els.globalError.innerHTML = `<span class="alert-icon" aria-hidden="true">⚠️</span><div>${escapeHtml(message)}</div>`;
    els.globalError.hidden = false;
  }

  /* --------------------------------------------------------------------------
     LocalStorage Helpers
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
      console.error("Failed to save orders to localStorage:", err);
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

  function getActiveOrdersForLocker(lockerId) {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    return orders.filter(
      (o) => o.lid === lockerId && o.status !== "completed" && !usedTokens[o.tk]
    );
  }

  function allocateAvailableBox(locker) {
    const boxCount = locker.boxCount || 6;
    const activeOrders = getActiveOrdersForLocker(locker.id);
    const usedBoxes = new Set(activeOrders.map((o) => Number(o.box)));

    for (let b = 1; b <= boxCount; b += 1) {
      if (!usedBoxes.has(b)) {
        return { box: b, wasFull: false };
      }
    }
    // If all 6 demo boxes are occupied in localStorage, wrap cleanly
    const fallbackBox = (activeOrders.length % boxCount) + 1;
    return { box: fallbackBox, wasFull: true };
  }

  /* --------------------------------------------------------------------------
     Order & QR Code Generation
     -------------------------------------------------------------------------- */
  function generateOrderId() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const rand = String(Math.floor(1000 + Math.random() * 9000));
    return `NGN-${y}${m}${d}-${rand}`;
  }

  function generateSixDigitPin() {
    if (window.crypto && window.crypto.getRandomValues) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      return String(arr[0] % 1000000).padStart(6, "0");
    }
    return String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
  }

  function generateUnlockToken(length = 10) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let result = "";
    if (window.crypto && window.crypto.getRandomValues) {
      const bytes = new Uint8Array(length);
      window.crypto.getRandomValues(bytes);
      for (let i = 0; i < length; i += 1) {
        result += chars[bytes[i] % chars.length];
      }
      return result;
    }
    for (let i = 0; i < length; i += 1) {
      result += chars[Math.floor(Math.random() * chars.length)];
    }
    return result;
  }

  function buildQrPayloadString(order) {
    const payload = {
      oid: order.oid,
      lid: order.lid,
      box: order.box,
      sm: order.sm,
      cnt: order.cnt,
      pin: order.pin,
      tk: order.tk
    };
    return JSON.stringify(payload);
  }

  function renderQrToCanvas(canvasEl, qrText) {
    if (!window.QRCode || typeof window.QRCode.toCanvas !== "function") {
      showGlobalError("QRコード生成ライブラリの読み込みに失敗しました。通信環境を確認してページを再読み込みしてください。");
      return;
    }
    window.QRCode.toCanvas(
      canvasEl,
      qrText,
      {
        width: 240,
        margin: 2,
        errorCorrectionLevel: "M",
        color: {
          dark: "#111814",
          light: "#ffffff"
        }
      },
      (err) => {
        if (err) {
          console.error("QRCode generation error:", err);
          showGlobalError("QRコードの生成中にエラーが発生しました。");
        }
      }
    );
  }

  function downloadCanvasPng(canvasEl, filename) {
    try {
      const dataUrl = canvasEl.toDataURL("image/png");
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      showToast("QRコード画像を保存しました");
    } catch (err) {
      console.error("QR PNG download error:", err);
      showToast("画像の保存に失敗しました");
    }
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast("QRテキスト（JSON）をコピーしました");
    } catch (err) {
      console.error("Clipboard copy failed:", err);
      showToast("コピーに失敗しました");
    }
  }

  /* --------------------------------------------------------------------------
     Data Lookups
     -------------------------------------------------------------------------- */
  function getSelectedLocker() {
    if (!state.db || !state.selectedLockerId) return null;
    return state.db.lockers.find((l) => l.id === state.selectedLockerId) || null;
  }

  function getSelectedSupermarket() {
    if (!state.db || !state.selectedSupermarketId) return null;
    return state.db.supermarkets.find((s) => s.id === state.selectedSupermarketId) || null;
  }

  function getProductsForSupermarket(supermarketId) {
    if (!state.db) return [];
    return state.db.products.filter((p) => p.supermarketId === supermarketId);
  }

  function calculateCartMetrics() {
    const products = getProductsForSupermarket(state.selectedSupermarketId);
    const items = [];
    let totalCount = 0;
    let subtotal = 0;
    let totalWeightG = 0;

    for (const product of products) {
      const qty = Number(state.cart[product.id] || 0);
      if (qty > 0) {
        items.push({
          id: product.id,
          name: product.name,
          price: product.price,
          weightG: product.weightG,
          emoji: product.emoji,
          qty
        });
        totalCount += qty;
        subtotal += product.price * qty;
        totalWeightG += product.weightG * qty;
      }
    }

    const sm = getSelectedSupermarket();
    const deliveryFee = sm ? sm.deliveryFee : 0;
    const grandTotal = totalCount > 0 ? subtotal + deliveryFee : 0;

    return { items, totalCount, subtotal, deliveryFee, grandTotal, totalWeightG };
  }

  /* --------------------------------------------------------------------------
     Rendering Functions
     -------------------------------------------------------------------------- */
  function updateHistoryCountBadge() {
    const orders = loadOrders();
    els.historyCountPill.textContent = String(orders.length);
  }

  function switchTab(tab) {
    state.currentTab = tab;
    const isNew = tab === "new";
    els.tabNewOrder.classList.toggle("is-active", isNew);
    els.tabNewOrder.setAttribute("aria-selected", String(isNew));
    els.tabHistory.classList.toggle("is-active", !isNew);
    els.tabHistory.setAttribute("aria-selected", String(!isNew));

    els.viewOrderFlow.hidden = !isNew;
    els.viewHistory.hidden = isNew;

    if (!isNew) {
      renderHistory();
    } else {
      renderLockers();
    }
  }

  function goToStep(stepNumber) {
    state.currentStep = stepNumber;

    els.stepSections.forEach((sec, idx) => {
      sec.hidden = idx + 1 !== stepNumber;
    });

    els.stepperBtns.forEach((btn, idx) => {
      const s = idx + 1;
      btn.classList.toggle("is-current", s === stepNumber);
      btn.classList.toggle("is-done", s < stepNumber);

      // Allow jumping back to earlier steps (except after completing step 4, allow jumping to 1-3 to start fresh)
      if (s < stepNumber && stepNumber < 4) {
        btn.disabled = false;
      } else if (s === stepNumber) {
        btn.disabled = false;
      } else {
        btn.disabled = true;
      }
    });

    if (stepNumber === 1) renderLockers();
    if (stepNumber === 2) renderSupermarkets();
    if (stepNumber === 3) renderCatalogStep();
    if (stepNumber === 4) renderOrderTicket();

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderLockers() {
    if (!state.db) return;
    els.lockerList.innerHTML = "";

    state.db.lockers.forEach((locker) => {
      const activeCount = getActiveOrdersForLocker(locker.id).length;
      const freeCount = Math.max(0, (locker.boxCount || 6) - activeCount);
      const isSelected = state.selectedLockerId === locker.id;
      const smNames = locker.availableSupermarketIds
        .map((id) => {
          const sm = state.db.supermarkets.find((s) => s.id === id);
          return sm ? sm.name.split(" ")[0] : id;
        })
        .join("・");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-card${isSelected ? " is-selected" : ""}`;
      btn.innerHTML = `
        <div class="choice-top">
          <span class="badge badge-green">${escapeHtml(locker.id)}</span>
          <span class="badge ${freeCount > 0 ? "badge-blue" : "badge-amber"} tabular-nums">
            空き Box ${freeCount} / ${locker.boxCount}
          </span>
        </div>
        <h3 class="choice-title">📍 ${escapeHtml(locker.name)}</h3>
        <p class="choice-meta">${escapeHtml(locker.address)}</p>
        <div class="choice-footer">
          <span>対応スーパー：${escapeHtml(smNames)}</span>
          <span>選ぶ →</span>
        </div>
      `;
      btn.addEventListener("click", () => {
        if (state.selectedLockerId !== locker.id) {
          state.selectedLockerId = locker.id;
          state.selectedSupermarketId = null;
          state.cart = {};
        }
        goToStep(2);
      });
      els.lockerList.appendChild(btn);
    });
  }

  function renderSupermarkets() {
    const locker = getSelectedLocker();
    if (!locker) {
      goToStep(1);
      return;
    }

    els.step2LockerLabel.textContent = `${locker.id}: ${locker.name}`;
    els.supermarketList.innerHTML = "";

    const availableSupermarkets = state.db.supermarkets.filter((sm) =>
      locker.availableSupermarketIds.includes(sm.id)
    );

    availableSupermarkets.forEach((sm) => {
      const productCount = getProductsForSupermarket(sm.id).filter((p) => p.inStock).length;
      const isSelected = state.selectedSupermarketId === sm.id;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-card${isSelected ? " is-selected" : ""}`;
      btn.innerHTML = `
        <div class="choice-top">
          <span class="badge badge-green">🏪 ${escapeHtml(sm.area)}</span>
          <span class="badge badge-amber tabular-nums">配送料 ${formatYen(sm.deliveryFee)}</span>
        </div>
        <h3 class="choice-title">${escapeHtml(sm.name)}</h3>
        <p class="choice-meta">${escapeHtml(sm.description)}</p>
        <div class="choice-footer">
          <span class="tabular-nums">取扱商品 ${productCount}品目</span>
          <span>商品を見る →</span>
        </div>
      `;
      btn.addEventListener("click", () => {
        if (state.selectedSupermarketId !== sm.id) {
          state.selectedSupermarketId = sm.id;
          state.selectedCategory = "すべて";
          state.cart = {};
        }
        goToStep(3);
      });
      els.supermarketList.appendChild(btn);
    });
  }

  function renderCatalogStep() {
    const locker = getSelectedLocker();
    const sm = getSelectedSupermarket();
    if (!locker || !sm) {
      goToStep(1);
      return;
    }

    els.step3ContextLabel.textContent = `${locker.name} ／ ${sm.name}`;
    renderCategoryPills();
    renderProducts();
    renderCartAndPayload();
  }

  function renderCategoryPills() {
    const products = getProductsForSupermarket(state.selectedSupermarketId);
    const categories = ["すべて", ...new Set(products.map((p) => p.category))];

    els.categoryBar.innerHTML = "";
    categories.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cat-pill${state.selectedCategory === cat ? " is-active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        state.selectedCategory = cat;
        renderCategoryPills();
        renderProducts();
      });
      els.categoryBar.appendChild(btn);
    });
  }

  function renderProducts() {
    const allProducts = getProductsForSupermarket(state.selectedSupermarketId);
    const filtered =
      state.selectedCategory === "すべて"
        ? allProducts
        : allProducts.filter((p) => p.category === state.selectedCategory);

    els.productGrid.innerHTML = "";

    filtered.forEach((product) => {
      const qty = Number(state.cart[product.id] || 0);
      const card = document.createElement("article");
      card.className = `product-card${qty > 0 ? " in-cart" : ""}${!product.inStock ? " is-soldout" : ""}`;

      card.innerHTML = `
        <div class="product-emoji" aria-hidden="true">${escapeHtml(product.emoji)}</div>
        <div class="product-body">
          <div class="product-cat-row">
            <span class="badge badge-gray">${escapeHtml(product.category)}</span>
            ${!product.inStock ? `<span class="badge badge-amber">売切れ</span>` : ""}
          </div>
          <h3 class="product-name">${escapeHtml(product.name)}</h3>
          <div class="product-specs tabular-nums">
            <span class="product-price">${formatYen(product.price)}</span>
            <span class="product-weight">重さ ${formatWeight(product.weightG)}</span>
          </div>
          <div class="qty-controls">
            <button type="button" class="qty-btn is-minus" aria-label="${escapeHtml(product.name)}を1つ減らす" ${
              !product.inStock || qty <= 0 ? "disabled" : ""
            }>−</button>
            <span class="qty-value tabular-nums">${qty}</span>
            <button type="button" class="qty-btn is-plus" aria-label="${escapeHtml(product.name)}を1つ追加" ${
              !product.inStock ? "disabled" : ""
            }>＋</button>
          </div>
        </div>
      `;

      const minusBtn = card.querySelector(".is-minus");
      const plusBtn = card.querySelector(".is-plus");

      minusBtn.addEventListener("click", () => {
        if (qty > 0) {
          state.cart[product.id] = qty - 1;
          if (state.cart[product.id] <= 0) delete state.cart[product.id];
          renderProducts();
          renderCartAndPayload();
        }
      });

      plusBtn.addEventListener("click", () => {
        if (!product.inStock) return;
        state.cart[product.id] = qty + 1;
        renderProducts();
        renderCartAndPayload();
      });

      els.productGrid.appendChild(card);
    });
  }

  function renderCartAndPayload() {
    const metrics = calculateCartMetrics();
    const maxG = state.maxPayloadG;
    const pct = Math.round((metrics.totalWeightG / maxG) * 100);
    const visualPct = Math.min(100, pct);
    const isOver = metrics.totalWeightG > maxG;
    const isWarning = !isOver && pct >= 80;

    // Payload meter
    els.payloadNumbers.textContent = `${metrics.totalWeightG.toLocaleString("ja-JP")} g / ${maxG.toLocaleString("ja-JP")} g (${pct}%)`;
    els.payloadFill.style.width = `${visualPct}%`;
    els.payloadProgressbar.setAttribute("aria-valuenow", String(metrics.totalWeightG));
    els.payloadProgressbar.setAttribute("aria-valuemax", String(maxG));

    els.payloadCard.classList.toggle("is-over", isOver);
    els.payloadCard.classList.toggle("is-warning", isWarning);
    els.payloadWarning.hidden = !isOver;

    // Cart list
    els.cartItemCount.textContent = String(metrics.totalCount);
    els.btnClearCart.hidden = metrics.totalCount === 0;

    if (metrics.items.length === 0) {
      els.cartItemsList.innerHTML = `<li class="cart-item-row" style="color: var(--text-muted); border: 0;">まだ商品が選択されていません。上のリストから「＋」で追加してください。</li>`;
    } else {
      els.cartItemsList.innerHTML = metrics.items
        .map(
          (item) => `
            <li class="cart-item-row tabular-nums">
              <span>${escapeHtml(item.emoji)} ${escapeHtml(item.name)} × ${item.qty}</span>
              <strong>${formatYen(item.price * item.qty)}</strong>
            </li>
          `
        )
        .join("");
    }

    els.cartSubtotal.textContent = formatYen(metrics.subtotal);
    els.cartDeliveryFee.textContent = metrics.totalCount > 0 ? formatYen(metrics.deliveryFee) : "0円";
    els.cartGrandTotal.textContent = formatYen(metrics.grandTotal);

    els.btnConfirmOrder.disabled = metrics.totalCount === 0 || isOver;
  }

  function confirmOrder() {
    const locker = getSelectedLocker();
    const sm = getSelectedSupermarket();
    const metrics = calculateCartMetrics();

    if (!locker || !sm || metrics.totalCount === 0) return;
    if (metrics.totalWeightG > state.maxPayloadG) {
      showToast("積載重量オーバーのため注文できません");
      return;
    }

    const allocation = allocateAvailableBox(locker);
    const order = {
      oid: generateOrderId(),
      lid: locker.id,
      lockerName: locker.name,
      lockerAddress: locker.address,
      box: allocation.box,
      sm: sm.name,
      smId: sm.id,
      cnt: metrics.totalCount,
      pin: generateSixDigitPin(),
      tk: generateUnlockToken(10),
      items: metrics.items,
      subtotal: metrics.subtotal,
      deliveryFee: metrics.deliveryFee,
      totalPrice: metrics.grandTotal,
      totalWeightG: metrics.totalWeightG,
      status: "pending",
      createdAt: new Date().toISOString()
    };

    const orders = loadOrders();
    orders.unshift(order);
    saveOrders(orders);
    updateHistoryCountBadge();

    state.latestOrder = order;
    state.cart = {};

    if (allocation.wasFull) {
      showToast(`全Box使用中のためデモ用に Box #${order.box} を割り当てました`);
    } else {
      showToast(`注文確定！Box #${order.box} の開錠QRコードを発行しました`);
    }

    goToStep(4);
  }

  function renderOrderTicket() {
    const order = state.latestOrder;
    if (!order) {
      goToStep(1);
      return;
    }

    els.qrBoxNumber.textContent = `Box #${order.box}`;
    els.qrPinCode.textContent = formatPin(order.pin);
    els.qrOrderId.textContent = order.oid;
    els.qrLockerInfo.textContent = `${order.lid}: ${order.lockerName}（${order.lockerAddress}）`;
    els.qrSupermarketName.textContent = order.sm;
    els.qrItemsSummary.textContent = `${order.cnt}点（${order.items.map((i) => `${i.name}×${i.qty}`).join("、")}）`;
    els.qrTotalSummary.textContent = `${formatYen(order.totalPrice)} ／ ${formatWeight(order.totalWeightG)}`;
    if (els.btnGoStoreTest) {
      els.btnGoStoreTest.href = `./store.html?store=${encodeURIComponent(order.smId)}`;
    }
    els.btnGoLockerTest.href = `./locker.html?locker=${encodeURIComponent(order.lid)}`;

    const qrString = buildQrPayloadString(order);
    renderQrToCanvas(els.orderQrCanvas, qrString);
  }

  /* --------------------------------------------------------------------------
     Order History Rendering & Modal
     -------------------------------------------------------------------------- */
  function getOrderStatusBadge(order, usedTokens) {
    if (order.status === "completed" || usedTokens[order.tk]) {
      return { label: "✅ 受取済", className: "badge-gray" };
    }
    if (order.status === "stored") {
      return { label: "📦 荷物格納中", className: "badge-blue" };
    }
    if (order.status === "delivering") {
      return { label: "🚁 ドローン飛行中", className: "badge-amber" };
    }
    return { label: "🏪 スーパー積み込み待ち", className: "badge-amber" };
  }

  function renderHistory() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    updateHistoryCountBadge();

    els.btnClearHistory.hidden = orders.length === 0;

    if (orders.length === 0) {
      els.historyList.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon" aria-hidden="true">📭</div>
          <p><strong>注文履歴はまだありません</strong></p>
          <p>「新しく注文する」タブから商品を注文すると、ここに開錠QRコードが保存されます。</p>
        </div>
      `;
      return;
    }

    els.historyList.innerHTML = "";

    orders.forEach((order) => {
      const badge = getOrderStatusBadge(order, usedTokens);
      const card = document.createElement("article");
      card.className = "history-card";
      card.innerHTML = `
        <div class="history-top">
          <span class="badge ${badge.className}">${badge.label}</span>
          <span class="badge badge-green tabular-nums">${escapeHtml(order.lid)} / Box #${order.box}</span>
          <span style="font-size:0.86rem; color:var(--text-muted); margin-left:auto;" class="tabular-nums">${escapeHtml(formatDateTime(order.createdAt))}</span>
        </div>
        <div>
          <strong style="font-size:1.08rem;">${escapeHtml(order.lockerName)}</strong>
          <div style="font-size:0.94rem; color:var(--text-sub); margin-top:0.15rem;">
            ${escapeHtml(order.sm)} ／ ${order.cnt}点 ／ <span class="tabular-nums">${formatYen(order.totalPrice)}</span>
          </div>
          <div style="font-size:0.86rem; color:var(--text-muted); margin-top:0.15rem;" class="tabular-nums">
            注文ID: ${escapeHtml(order.oid)} ／ 予備PIN: <strong>${formatPin(order.pin)}</strong>
          </div>
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-primary btn-sm btn-open-qr">📱 QRコードを再表示</button>
          <a class="btn btn-secondary btn-sm" href="./locker.html?locker=${encodeURIComponent(order.lid)}">📦 ロッカー画面へ</a>
        </div>
      `;

      card.querySelector(".btn-open-qr").addEventListener("click", () => {
        openHistoryQrModal(order);
      });

      els.historyList.appendChild(card);
    });
  }

  function openHistoryQrModal(order) {
    state.modalOrder = order;
    els.modalHistoryBox.textContent = `Box #${order.box}`;
    els.modalHistoryLocker.textContent = `${order.lid}: ${order.lockerName}`;
    els.modalHistoryPin.textContent = formatPin(order.pin);
    els.modalHistoryOid.textContent = order.oid;
    els.modalHistorySm.textContent = order.sm;
    els.modalHistorySummary.textContent = `${order.cnt}点 ／ ${formatYen(order.totalPrice)}`;
    els.btnModalGoLocker.href = `./locker.html?locker=${encodeURIComponent(order.lid)}`;

    els.historyQrModal.hidden = false;
    renderQrToCanvas(els.historyQrCanvas, buildQrPayloadString(order));
  }

  function closeHistoryQrModal() {
    els.historyQrModal.hidden = true;
    state.modalOrder = null;
  }

  /* --------------------------------------------------------------------------
     Event Listeners & Initialization
     -------------------------------------------------------------------------- */
  function bindEvents() {
    els.tabNewOrder.addEventListener("click", () => switchTab("new"));
    els.tabHistory.addEventListener("click", () => switchTab("history"));

    els.stepperBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetStep = Number(btn.dataset.step);
        if (targetStep < state.currentStep && state.currentStep < 4) {
          goToStep(targetStep);
        }
      });
    });

    els.btnBackToStep1.addEventListener("click", () => goToStep(1));
    els.btnBackToStep2.addEventListener("click", () => goToStep(2));

    els.btnClearCart.addEventListener("click", () => {
      state.cart = {};
      renderProducts();
      renderCartAndPayload();
      showToast("カートを空にしました");
    });

    els.btnConfirmOrder.addEventListener("click", confirmOrder);

    els.btnDownloadQr.addEventListener("click", () => {
      if (!state.latestOrder) return;
      downloadCanvasPng(els.orderQrCanvas, `qr_${state.latestOrder.oid}.png`);
    });

    els.btnCopyQrText.addEventListener("click", () => {
      if (!state.latestOrder) return;
      copyTextToClipboard(buildQrPayloadString(state.latestOrder));
    });

    els.btnStartNewOrder.addEventListener("click", () => {
      state.selectedSupermarketId = null;
      state.cart = {};
      state.latestOrder = null;
      goToStep(1);
    });

    els.btnClearHistory.addEventListener("click", () => {
      if (!window.confirm("このブラウザに保存された注文履歴をすべて削除しますか？")) {
        return;
      }
      saveOrders([]);
      renderHistory();
      showToast("注文履歴を削除しました");
    });

    els.btnModalDownloadQr.addEventListener("click", () => {
      if (!state.modalOrder) return;
      downloadCanvasPng(els.historyQrCanvas, `qr_${state.modalOrder.oid}.png`);
    });

    els.btnModalCopyQr.addEventListener("click", () => {
      if (!state.modalOrder) return;
      copyTextToClipboard(buildQrPayloadString(state.modalOrder));
    });

    els.btnCloseHistoryModal.addEventListener("click", closeHistoryQrModal);
    els.historyQrModal.addEventListener("click", (e) => {
      if (e.target === els.historyQrModal) {
        closeHistoryQrModal();
      }
    });

    window.addEventListener("storage", () => {
      updateHistoryCountBadge();
      if (state.currentTab === "history") {
        renderHistory();
      } else if (state.currentStep === 1) {
        renderLockers();
      }
    });
  }

  async function init() {
    bindEvents();
    updateHistoryCountBadge();

    try {
      const response = await fetch("./data/db.json");
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.db = await response.json();
      state.maxPayloadG = Number(state.db.maxPayloadG) || DEFAULT_MAX_PAYLOAD_G;
      goToStep(1);
    } catch (err) {
      console.error("Failed to load ./data/db.json:", err);
      showGlobalError(
        "データベース（./data/db.json）の読み込みに失敗しました。ローカルサーバーまたはGitHub Pages経由でアクセスしてください。"
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
