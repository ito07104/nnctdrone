/* ==========================================================================
   信州ドローン宅配便 - ユーザー注文＆QRコード発行ロジック (js/order.js)
   ※ 既存のDB読込・Box自動割当・コンパクトJSON QR生成・localStorage履歴ロジックを維持
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    ORDERS: "nagano_drone_orders_v1",
    USED_TOKENS: "nagano_drone_used_tokens_v1"
  };

  const DEFAULT_MAX_PAYLOAD_G = 5000;

  const state = {
    db: null,
    maxPayloadG: DEFAULT_MAX_PAYLOAD_G,
    selectedLockerId: null,
    selectedSupermarketId: null,
    selectedCategory: "すべて",
    cart: {}, // { [productId]: qty }
    latestOrder: null,
    modalOrder: null
  };

  const els = {
    globalError: document.getElementById("global-error"),
    appLogoHome: document.getElementById("app-logo-home"),
    btnOpenHistory: document.getElementById("btn-open-history"),
    historyCountBadge: document.getElementById("history-count-badge"),

    btnOpenLockerSheet: document.getElementById("btn-open-locker-sheet"),
    activeLockerName: document.getElementById("active-locker-name"),

    viewShop: document.getElementById("view-shop"),
    storesCountHint: document.getElementById("stores-count-hint"),
    supermarketStrip: document.getElementById("supermarket-strip"),
    activeStoreFeeHint: document.getElementById("active-store-fee-hint"),
    categoryTabs: document.getElementById("category-tabs"),
    productList: document.getElementById("product-list"),

    floatingCartWrap: document.getElementById("floating-cart-wrap"),
    btnOpenCheckout: document.getElementById("btn-open-checkout"),
    cartBarCount: document.getElementById("cart-bar-count"),
    cartBarWeight: document.getElementById("cart-bar-weight"),
    cartBarFill: document.getElementById("cart-bar-fill"),
    cartBarTotal: document.getElementById("cart-bar-total"),

    viewTicket: document.getElementById("view-ticket"),
    orderQrCanvas: document.getElementById("order-qr-canvas"),
    btnDownloadQr: document.getElementById("btn-download-qr"),
    btnCopyQrText: document.getElementById("btn-copy-qr-text"),
    ticketLockerName: document.getElementById("ticket-locker-name"),
    ticketBoxBadge: document.getElementById("ticket-box-badge"),
    ticketPinCode: document.getElementById("ticket-pin-code"),
    ticketOrderId: document.getElementById("ticket-order-id"),
    ticketSupermarketName: document.getElementById("ticket-supermarket-name"),
    ticketItemsSummary: document.getElementById("ticket-items-summary"),
    ticketTotalSummary: document.getElementById("ticket-total-summary"),
    btnGoLockerTest: document.getElementById("btn-go-locker-test"),
    btnGoStoreTest: document.getElementById("btn-go-store-test"),
    btnStartNewOrder: document.getElementById("btn-start-new-order"),

    lockerSheet: document.getElementById("locker-sheet"),
    btnCloseLockerSheet: document.getElementById("btn-close-locker-sheet"),
    lockerChoiceList: document.getElementById("locker-choice-list"),

    checkoutSheet: document.getElementById("checkout-sheet"),
    btnCloseCheckoutSheet: document.getElementById("btn-close-checkout-sheet"),
    checkoutLockerLabel: document.getElementById("checkout-locker-label"),
    checkoutStoreLabel: document.getElementById("checkout-store-label"),
    checkoutWeightBox: document.getElementById("checkout-weight-box"),
    checkoutWeightNumbers: document.getElementById("checkout-weight-numbers"),
    checkoutWeightProgressbar: document.getElementById("checkout-weight-progressbar"),
    checkoutWeightFill: document.getElementById("checkout-weight-fill"),
    checkoutWeightWarning: document.getElementById("checkout-weight-warning"),
    checkoutItemCount: document.getElementById("checkout-item-count"),
    btnClearCart: document.getElementById("btn-clear-cart"),
    checkoutItemsList: document.getElementById("checkout-items-list"),
    checkoutSubtotal: document.getElementById("checkout-subtotal"),
    checkoutDeliveryFee: document.getElementById("checkout-delivery-fee"),
    checkoutGrandTotal: document.getElementById("checkout-grand-total"),
    btnConfirmOrder: document.getElementById("btn-confirm-order"),

    historySheet: document.getElementById("history-sheet"),
    btnCloseHistorySheet: document.getElementById("btn-close-history-sheet"),
    btnClearHistory: document.getElementById("btn-clear-history"),
    historyList: document.getElementById("history-list"),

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
    return `${Number(grams).toLocaleString("ja-JP")}g`;
  }

  function formatKg(grams, digits = 1) {
    return (Number(grams) / 1000).toFixed(digits);
  }

  function formatBoxCode(boxNum) {
    return `BOX ${String(boxNum).padStart(2, "0")}`;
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
    setTimeout(() => toast.remove(), 2600);
  }

  function showGlobalError(message) {
    els.globalError.innerHTML = `<span class="alert-icon" aria-hidden="true">⚠️</span><div>${escapeHtml(message)}</div>`;
    els.globalError.hidden = false;
  }

  /* --------------------------------------------------------------------------
     LocalStorage Helpers (Preserved Identically)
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
    const fallbackBox = (activeOrders.length % boxCount) + 1;
    return { box: fallbackBox, wasFull: true };
  }

  /* --------------------------------------------------------------------------
     Order & QR Code Generation (Preserved Identically)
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

  function renderQrToCanvas(canvasEl, qrText, width = 210) {
    if (!window.QRCode || typeof window.QRCode.toCanvas !== "function") {
      showGlobalError("QRコード生成ライブラリの読み込みに失敗しました。再読み込みしてください。");
      return;
    }
    window.QRCode.toCanvas(
      canvasEl,
      qrText,
      {
        width,
        margin: 2,
        errorCorrectionLevel: "M",
        color: {
          dark: "#111827",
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

  function getCompatibleSupermarkets(locker) {
    if (!state.db || !locker) return [];
    return state.db.supermarkets.filter((sm) =>
      locker.availableSupermarketIds.includes(sm.id)
    );
  }

  function getProductsForSupermarket(supermarketId) {
    if (!state.db || !supermarketId) return [];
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
     UI Rendering: Delivery Bar, Stores, Categories, Products, Cart Bar
     -------------------------------------------------------------------------- */
  function updateHistoryBadge() {
    const count = loadOrders().length;
    els.historyCountBadge.textContent = String(count);
    els.historyCountBadge.hidden = count === 0;
  }

  function selectLocker(lockerId, silent = false) {
    const locker = state.db.lockers.find((l) => l.id === lockerId);
    if (!locker) return;

    const prevLockerId = state.selectedLockerId;
    state.selectedLockerId = locker.id;

    const compatible = getCompatibleSupermarkets(locker);
    const stillValid = compatible.some((s) => s.id === state.selectedSupermarketId);
    if (!stillValid) {
      state.selectedSupermarketId = compatible[0] ? compatible[0].id : null;
      state.selectedCategory = "すべて";
      state.cart = {};
    }

    renderDeliveryBar();
    renderSupermarketStrip();
    renderCategoryTabs();
    renderProductList();
    renderFloatingCart();

    if (!silent && prevLockerId && prevLockerId !== locker.id) {
      showToast(`配達先を「${locker.name}」に変更しました`);
    }
  }

  function selectSupermarket(smId) {
    if (state.selectedSupermarketId === smId) return;
    const hadItems = Object.keys(state.cart).length > 0;
    state.selectedSupermarketId = smId;
    state.selectedCategory = "すべて";
    state.cart = {};

    renderSupermarketStrip();
    renderCategoryTabs();
    renderProductList();
    renderFloatingCart();

    if (hadItems) {
      showToast("お店を切り替えたためカートをリセットしました");
    }
  }

  function renderDeliveryBar() {
    const locker = getSelectedLocker();
    els.activeLockerName.textContent = locker
      ? `${locker.name}（${locker.id}）`
      : "ロッカーを選択してください";
  }

  function renderLockerSheetList() {
    if (!state.db) return;
    els.lockerChoiceList.innerHTML = "";

    state.db.lockers.forEach((locker) => {
      const activeCount = getActiveOrdersForLocker(locker.id).length;
      const freeCount = Math.max(0, (locker.boxCount || 6) - activeCount);
      const isSelected = locker.id === state.selectedLockerId;
      const smCount = locker.availableSupermarketIds.length;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `locker-choice-btn${isSelected ? " is-selected" : ""}`;
      btn.innerHTML = `
        <div>
          <div class="locker-choice-title">${escapeHtml(locker.name)}</div>
          <div class="locker-choice-addr">${escapeHtml(locker.address)}</div>
          <div class="locker-choice-meta tabular-nums">
            <span class="badge badge-gray">${escapeHtml(locker.id)}</span>
            <span class="badge ${freeCount > 0 ? "badge-green" : "badge-amber"}">空き ${freeCount}/${locker.boxCount}</span>
            <span class="badge badge-gray">対応スーパー ${smCount}店舗</span>
          </div>
        </div>
        ${isSelected ? `<span class="store-check" aria-label="選択中">✓</span>` : ""}
      `;

      btn.addEventListener("click", () => {
        selectLocker(locker.id);
        closeSheet(els.lockerSheet);
      });

      els.lockerChoiceList.appendChild(btn);
    });
  }

  function renderSupermarketStrip() {
    const locker = getSelectedLocker();
    const stores = getCompatibleSupermarkets(locker);
    els.storesCountHint.textContent = `${stores.length}店舗が配達可能`;
    els.supermarketStrip.innerHTML = "";

    stores.forEach((sm) => {
      const isSelected = sm.id === state.selectedSupermarketId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "option";
      btn.setAttribute("aria-selected", String(isSelected));
      btn.className = `store-chip-card${isSelected ? " is-selected" : ""}`;
      btn.innerHTML = `
        <div class="store-chip-top">
          <span class="store-chip-name">${escapeHtml(sm.name)}</span>
          ${isSelected ? `<span class="store-check" aria-hidden="true">✓</span>` : ""}
        </div>
        <span class="store-chip-meta">${escapeHtml(sm.area)}</span>
        <span class="store-chip-fee tabular-nums">配送料 ${formatYen(sm.deliveryFee)}</span>
      `;
      btn.addEventListener("click", () => selectSupermarket(sm.id));
      els.supermarketStrip.appendChild(btn);
    });

    const activeStore = getSelectedSupermarket();
    els.activeStoreFeeHint.textContent = activeStore
      ? `配送料 ${formatYen(activeStore.deliveryFee)}・上限 ${formatKg(state.maxPayloadG, 1)}kg`
      : `上限 ${formatKg(state.maxPayloadG, 1)}kg`;
  }

  function renderCategoryTabs() {
    const products = getProductsForSupermarket(state.selectedSupermarketId);
    const categories = ["すべて", ...new Set(products.map((p) => p.category))];
    els.categoryTabs.innerHTML = "";

    categories.forEach((cat) => {
      const isActive = state.selectedCategory === cat;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.setAttribute("aria-selected", String(isActive));
      btn.className = `cat-pill${isActive ? " is-active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        state.selectedCategory = cat;
        renderCategoryTabs();
        renderProductList();
      });
      els.categoryTabs.appendChild(btn);
    });
  }

  function updateProductQuantity(productId, delta) {
    const current = Number(state.cart[productId] || 0);
    const next = Math.max(0, current + delta);
    if (next === 0) {
      delete state.cart[productId];
    } else {
      state.cart[productId] = next;
    }
    renderProductList();
    renderFloatingCart();
    if (!els.checkoutSheet.hidden) {
      renderCheckoutSheet();
    }
  }

  function renderProductList() {
    const allProducts = getProductsForSupermarket(state.selectedSupermarketId);
    const filtered =
      state.selectedCategory === "すべて"
        ? allProducts
        : allProducts.filter((p) => p.category === state.selectedCategory);

    els.productList.innerHTML = "";

    filtered.forEach((product) => {
      const qty = Number(state.cart[product.id] || 0);
      const row = document.createElement("article");
      row.className = `product-row${!product.inStock ? " is-soldout" : ""}`;

      let actionHtml = "";
      if (!product.inStock) {
        actionHtml = `<span class="badge badge-gray">売切れ</span>`;
      } else if (qty === 0) {
        actionHtml = `
          <button type="button" class="btn-add-pill btn-add-item" aria-label="${escapeHtml(product.name)}をカートに追加">
            ＋ 追加
          </button>
        `;
      } else {
        actionHtml = `
          <div class="qty-stepper" aria-label="${escapeHtml(product.name)}の数量">
            <button type="button" class="stepper-btn btn-minus-item" aria-label="1つ減らす">−</button>
            <span class="stepper-count tabular-nums">${qty}</span>
            <button type="button" class="stepper-btn is-plus btn-plus-item" aria-label="1つ増やす">＋</button>
          </div>
        `;
      }

      row.innerHTML = `
        <div class="product-thumb" aria-hidden="true">${escapeHtml(product.emoji)}</div>
        <div class="product-info">
          <h3 class="product-title">${escapeHtml(product.name)}</h3>
          <div class="product-sub tabular-nums">
            <span>${formatWeight(product.weightG)}</span>
            <span>·</span>
            <span>${escapeHtml(product.category)}</span>
          </div>
          <div class="product-price tabular-nums">
            ${formatYen(product.price)}<span class="product-price-tax">税込</span>
          </div>
        </div>
        <div class="product-action">${actionHtml}</div>
      `;

      const addBtn = row.querySelector(".btn-add-item");
      if (addBtn) {
        addBtn.addEventListener("click", () => updateProductQuantity(product.id, 1));
      }
      const minusBtn = row.querySelector(".btn-minus-item");
      if (minusBtn) {
        minusBtn.addEventListener("click", () => updateProductQuantity(product.id, -1));
      }
      const plusBtn = row.querySelector(".btn-plus-item");
      if (plusBtn) {
        plusBtn.addEventListener("click", () => updateProductQuantity(product.id, 1));
      }

      els.productList.appendChild(row);
    });
  }

  function renderFloatingCart() {
    const metrics = calculateCartMetrics();
    const isTicketOpen = !els.viewTicket.hidden;

    if (metrics.totalCount === 0 || isTicketOpen) {
      els.floatingCartWrap.hidden = true;
      return;
    }

    const maxG = state.maxPayloadG;
    const pct = Math.min(100, Math.round((metrics.totalWeightG / maxG) * 100));
    const isOver = metrics.totalWeightG > maxG;

    els.floatingCartWrap.hidden = false;
    els.btnOpenCheckout.classList.toggle("is-over", isOver);
    els.cartBarCount.textContent = String(metrics.totalCount);
    els.cartBarWeight.textContent = isOver
      ? `⚠️ ${formatKg(metrics.totalWeightG, 1)} / ${formatKg(maxG, 1)}kg 超過`
      : `${formatKg(metrics.totalWeightG, 1)} / ${formatKg(maxG, 1)}kg`;
    els.cartBarFill.style.width = `${pct}%`;
    els.cartBarTotal.textContent = formatYen(metrics.grandTotal);
  }

  /* --------------------------------------------------------------------------
     Checkout Bottom Sheet
     -------------------------------------------------------------------------- */
  function renderCheckoutSheet() {
    const locker = getSelectedLocker();
    const sm = getSelectedSupermarket();
    const metrics = calculateCartMetrics();
    const maxG = state.maxPayloadG;
    const pct = Math.round((metrics.totalWeightG / maxG) * 100);
    const visualPct = Math.min(100, pct);
    const isOver = metrics.totalWeightG > maxG;
    const isWarning = !isOver && pct >= 80;

    if (metrics.totalCount === 0) {
      closeSheet(els.checkoutSheet);
      return;
    }

    els.checkoutLockerLabel.textContent = locker ? `${locker.name}（${locker.id}）` : "-";
    els.checkoutStoreLabel.textContent = sm ? sm.name : "-";

    els.checkoutWeightBox.classList.toggle("is-over", isOver);
    els.checkoutWeightBox.classList.toggle("is-warning", isWarning);
    els.checkoutWeightNumbers.textContent = `${formatKg(metrics.totalWeightG, 2)} / ${formatKg(maxG, 2)} kg (${pct}%)`;
    els.checkoutWeightFill.style.width = `${visualPct}%`;
    els.checkoutWeightProgressbar.setAttribute("aria-valuenow", String(metrics.totalWeightG));
    els.checkoutWeightWarning.hidden = !isOver;

    els.checkoutItemCount.textContent = String(metrics.totalCount);
    els.checkoutItemsList.innerHTML = "";

    metrics.items.forEach((item) => {
      const li = document.createElement("li");
      li.className = "checkout-item";
      li.innerHTML = `
        <div style="min-width: 0; flex: 1;">
          <div style="font-weight: 700; color: var(--text-main);">${escapeHtml(item.emoji)} ${escapeHtml(item.name)}</div>
          <div style="font-size: 0.78rem; color: var(--text-muted);" class="tabular-nums">
            ${formatWeight(item.weightG * item.qty)} · ${formatYen(item.price * item.qty)}
          </div>
        </div>
        <div class="qty-stepper">
          <button type="button" class="stepper-btn btn-sheet-minus" aria-label="1つ減らす">−</button>
          <span class="stepper-count tabular-nums">${item.qty}</span>
          <button type="button" class="stepper-btn is-plus btn-sheet-plus" aria-label="1つ増やす">＋</button>
        </div>
      `;
      li.querySelector(".btn-sheet-minus").addEventListener("click", () =>
        updateProductQuantity(item.id, -1)
      );
      li.querySelector(".btn-sheet-plus").addEventListener("click", () =>
        updateProductQuantity(item.id, 1)
      );
      els.checkoutItemsList.appendChild(li);
    });

    els.checkoutSubtotal.textContent = formatYen(metrics.subtotal);
    els.checkoutDeliveryFee.textContent = formatYen(metrics.deliveryFee);
    els.checkoutGrandTotal.textContent = formatYen(metrics.grandTotal);
    els.btnConfirmOrder.disabled = metrics.totalCount === 0 || isOver;
  }

  /* --------------------------------------------------------------------------
     Order Confirmation & Digital Ticket Screen
     -------------------------------------------------------------------------- */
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
    updateHistoryBadge();

    state.latestOrder = order;
    state.cart = {};

    closeSheet(els.checkoutSheet);
    showTicketView(order);

    if (allocation.wasFull) {
      showToast(`全Box使用中のため ${formatBoxCode(order.box)} を割り当てました`);
    } else {
      showToast(`注文完了！${formatBoxCode(order.box)} のQRコードを発行しました`);
    }
  }

  function showTicketView(order) {
    els.viewShop.hidden = true;
    els.floatingCartWrap.hidden = true;
    els.viewTicket.hidden = false;

    els.ticketLockerName.textContent = `${order.lockerName}（${order.lid}）`;
    els.ticketBoxBadge.textContent = formatBoxCode(order.box);
    els.ticketPinCode.textContent = formatPin(order.pin);
    els.ticketOrderId.textContent = order.oid;
    els.ticketSupermarketName.textContent = order.sm;
    els.ticketItemsSummary.textContent = `${order.cnt}点（${formatWeight(order.totalWeightG)}）`;
    els.ticketTotalSummary.textContent = formatYen(order.totalPrice);
    els.btnGoLockerTest.href = `./locker.html?locker=${encodeURIComponent(order.lid)}`;
    els.btnGoStoreTest.href = `./store.html?store=${encodeURIComponent(order.smId)}`;

    renderQrToCanvas(els.orderQrCanvas, buildQrPayloadString(order), 210);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showShopView() {
    els.viewTicket.hidden = true;
    els.viewShop.hidden = false;
    renderProductList();
    renderFloatingCart();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* --------------------------------------------------------------------------
     Order History Sheet & QR Re-display Modal
     -------------------------------------------------------------------------- */
  function getOrderStatusBadge(order, usedTokens) {
    if (order.status === "completed" || usedTokens[order.tk]) {
      return { label: "受取済", className: "badge-gray" };
    }
    if (order.status === "stored") {
      return { label: "受取可能", className: "badge-green" };
    }
    if (order.status === "delivering") {
      return { label: "飛行中", className: "badge-sky" };
    }
    return { label: "準備中", className: "badge-amber" };
  }

  function renderHistorySheet() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    updateHistoryBadge();

    els.btnClearHistory.hidden = orders.length === 0;

    if (orders.length === 0) {
      els.historyList.innerHTML = `
        <div style="text-align: center; padding: 2rem 0.5rem; color: var(--text-muted);">
          <div style="font-size: 2rem; margin-bottom: 0.35rem;">📭</div>
          <p style="margin: 0; font-weight: 700; color: var(--text-main);">注文履歴はまだありません</p>
          <p style="margin: 0.25rem 0 0; font-size: 0.82rem;">注文を確定すると、ここからいつでも開錠QRコードを再表示できます。</p>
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
          <div style="display:flex; align-items:center; gap:0.35rem;">
            <span class="badge ${badge.className}">${badge.label}</span>
            <span class="badge badge-green tabular-nums">${formatBoxCode(order.box)}</span>
          </div>
          <span style="font-size: 0.76rem; color: var(--text-muted);" class="tabular-nums">${escapeHtml(formatDateTime(order.createdAt))}</span>
        </div>
        <div>
          <div style="font-weight: 800; font-size: 0.94rem; color: var(--text-main);">${escapeHtml(order.lockerName)}</div>
          <div style="font-size: 0.82rem; color: var(--text-sub);" class="tabular-nums">
            ${escapeHtml(order.sm)} · ${order.cnt}点 · ${formatYen(order.totalPrice)}
          </div>
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-soft btn-sm btn-open-qr" style="flex: 1;">QRを表示</button>
          <a class="btn btn-secondary btn-sm" href="./locker.html?locker=${encodeURIComponent(order.lid)}">ロッカーへ</a>
        </div>
      `;
      card.querySelector(".btn-open-qr").addEventListener("click", () => {
        closeSheet(els.historySheet);
        openHistoryQrModal(order);
      });
      els.historyList.appendChild(card);
    });
  }

  function openHistoryQrModal(order) {
    state.modalOrder = order;
    els.modalHistoryBox.textContent = formatBoxCode(order.box);
    els.modalHistoryLocker.textContent = `${order.lockerName}（${order.lid}）`;
    els.modalHistoryPin.textContent = formatPin(order.pin);
    els.modalHistoryOid.textContent = order.oid;
    els.modalHistorySm.textContent = order.sm;
    els.modalHistorySummary.textContent = `${order.cnt}点 · ${formatYen(order.totalPrice)}`;
    els.btnModalGoLocker.href = `./locker.html?locker=${encodeURIComponent(order.lid)}`;

    els.historyQrModal.hidden = false;
    renderQrToCanvas(els.historyQrCanvas, buildQrPayloadString(order), 196);
  }

  /* --------------------------------------------------------------------------
     Sheet & Modal Helpers
     -------------------------------------------------------------------------- */
  function openSheet(backdropEl) {
    backdropEl.hidden = false;
  }

  function closeSheet(backdropEl) {
    backdropEl.hidden = true;
  }

  /* --------------------------------------------------------------------------
     Event Listeners & Initialization
     -------------------------------------------------------------------------- */
  function bindEvents() {
    els.appLogoHome.addEventListener("click", (e) => {
      if (!els.viewTicket.hidden) {
        e.preventDefault();
        showShopView();
      }
    });

    els.btnOpenLockerSheet.addEventListener("click", () => {
      renderLockerSheetList();
      openSheet(els.lockerSheet);
    });
    els.btnCloseLockerSheet.addEventListener("click", () => closeSheet(els.lockerSheet));
    els.lockerSheet.addEventListener("click", (e) => {
      if (e.target === els.lockerSheet) closeSheet(els.lockerSheet);
    });

    els.btnOpenCheckout.addEventListener("click", () => {
      renderCheckoutSheet();
      openSheet(els.checkoutSheet);
    });
    els.btnCloseCheckoutSheet.addEventListener("click", () => closeSheet(els.checkoutSheet));
    els.checkoutSheet.addEventListener("click", (e) => {
      if (e.target === els.checkoutSheet) closeSheet(els.checkoutSheet);
    });

    els.btnClearCart.addEventListener("click", () => {
      state.cart = {};
      closeSheet(els.checkoutSheet);
      renderProductList();
      renderFloatingCart();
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
      state.latestOrder = null;
      showShopView();
    });

    els.btnOpenHistory.addEventListener("click", () => {
      renderHistorySheet();
      openSheet(els.historySheet);
    });
    els.btnCloseHistorySheet.addEventListener("click", () => closeSheet(els.historySheet));
    els.historySheet.addEventListener("click", (e) => {
      if (e.target === els.historySheet) closeSheet(els.historySheet);
    });

    els.btnClearHistory.addEventListener("click", () => {
      if (!window.confirm("保存された注文履歴をすべて削除しますか？")) return;
      saveOrders([]);
      renderHistorySheet();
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
    els.btnCloseHistoryModal.addEventListener("click", () => {
      els.historyQrModal.hidden = true;
      state.modalOrder = null;
    });
    els.historyQrModal.addEventListener("click", (e) => {
      if (e.target === els.historyQrModal) {
        els.historyQrModal.hidden = true;
        state.modalOrder = null;
      }
    });

    window.addEventListener("storage", () => {
      updateHistoryBadge();
      if (!els.historySheet.hidden) {
        renderHistorySheet();
      }
    });
  }

  async function init() {
    bindEvents();
    updateHistoryBadge();

    try {
      const response = await fetch("./data/db.json");
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.db = await response.json();
      state.maxPayloadG = Number(state.db.maxPayloadG) || DEFAULT_MAX_PAYLOAD_G;

      // Auto-select first locker & first compatible store for immediate modern delivery UX
      if (state.db.lockers && state.db.lockers.length > 0) {
        selectLocker(state.db.lockers[0].id, true);
      }
    } catch (err) {
      console.error("Failed to load ./data/db.json:", err);
      showGlobalError(
        "データベース（./data/db.json）の読み込みに失敗しました。ローカルサーバーまたはGitHub Pages経由でアクセスしてください。"
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
