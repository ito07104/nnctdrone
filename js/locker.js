/* ==========================================================================
   信州ドローン宅配便 - スマートロッカー端末シミュレーター (js/locker.js)
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    ORDERS: "nagano_drone_orders_v1",
    USED_TOKENS: "nagano_drone_used_tokens_v1",
    SOUND_MUTED: "nagano_drone_sound_muted_v1"
  };

  // Application State
  const state = {
    db: null,
    currentLockerId: null,
    isMuted: false,
    cameraRunning: false,
    html5QrCode: null,
    fileScanner: null,
    scanLocked: false,
    openBoxSession: null, // { box: number, payload: object }
    audioCtx: null
  };

  // DOM References
  const els = {
    globalError: document.getElementById("global-error"),
    lockerSelector: document.getElementById("locker-selector"),
    terminalAddress: document.getElementById("terminal-address"),
    btnSoundToggle: document.getElementById("btn-sound-toggle"),

    btnDroneArrive: document.getElementById("btn-drone-arrive"),
    deliveringCountBadge: document.getElementById("delivering-count-badge"),
    btnResetUsedTokens: document.getElementById("btn-reset-used-tokens"),

    lockerCabinet: document.getElementById("locker-cabinet"),
    lockerGrid: document.getElementById("locker-grid"),
    scanFeedback: document.getElementById("scan-feedback"),

    btnStartCamera: document.getElementById("btn-start-camera"),
    btnStopCamera: document.getElementById("btn-stop-camera"),
    cameraStage: document.getElementById("camera-stage"),
    cameraStatus: document.getElementById("camera-status"),

    fallbackTabs: Array.from(document.querySelectorAll(".fallback-tab")),
    fpanelFile: document.getElementById("fpanel-file"),
    fpanelPin: document.getElementById("fpanel-pin"),
    fpanelText: document.getElementById("fpanel-text"),

    qrFileInput: document.getElementById("qr-file-input"),
    qrFileStatus: document.getElementById("qr-file-status"),
    pinForm: document.getElementById("pin-form"),
    pinInput: document.getElementById("pin-input"),
    qrTextForm: document.getElementById("qr-text-form"),
    qrTextInput: document.getElementById("qr-text-input"),

    unlockModal: document.getElementById("unlock-modal"),
    unlockModalBox: document.getElementById("unlock-modal-box"),
    unlockModalTitle: document.getElementById("unlock-modal-title"),
    unlockDetailLocker: document.getElementById("unlock-detail-locker"),
    unlockDetailSm: document.getElementById("unlock-detail-sm"),
    unlockDetailOid: document.getElementById("unlock-detail-oid"),
    unlockDetailCnt: document.getElementById("unlock-detail-cnt"),
    btnCompletePickup: document.getElementById("btn-complete-pickup"),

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

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  function showGlobalError(message) {
    els.globalError.innerHTML = `<span class="alert-icon" aria-hidden="true">⚠️</span><div>${escapeHtml(message)}</div>`;
    els.globalError.hidden = false;
  }

  function showFeedback(type, message) {
    const icons = {
      error: "⚠️",
      warning: "⚠️",
      success: "✅",
      info: "ℹ️"
    };
    els.scanFeedback.className = `alert alert-${type}`;
    els.scanFeedback.innerHTML = `<span class="alert-icon" aria-hidden="true">${icons[type] || "ℹ️"}</span><div>${escapeHtml(message)}</div>`;
    els.scanFeedback.hidden = false;
  }

  function clearFeedback() {
    els.scanFeedback.hidden = true;
    els.scanFeedback.textContent = "";
  }

  /* --------------------------------------------------------------------------
     Web Audio API Sound Effects (Unlock Chime / Drone Arrival / Error / Close)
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

  function playToneSequence(notes, waveType = "triangle") {
    const ctx = getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      notes.forEach(({ freq, start, duration, gain = 0.16 }) => {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = waveType;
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
      console.warn("Audio playback skipped:", err);
    }
  }

  function playUnlockChime() {
    // Pleasant 3-note ascending smart locker chime (C5 -> E5 -> G5 -> C6)
    playToneSequence(
      [
        { freq: 523.25, start: 0.0, duration: 0.22, gain: 0.18 },
        { freq: 659.25, start: 0.12, duration: 0.24, gain: 0.18 },
        { freq: 783.99, start: 0.24, duration: 0.28, gain: 0.2 },
        { freq: 1046.5, start: 0.36, duration: 0.45, gain: 0.18 }
      ],
      "triangle"
    );
  }

  function playArrivalChime() {
    playToneSequence(
      [
        { freq: 587.33, start: 0.0, duration: 0.18, gain: 0.14 },
        { freq: 880.0, start: 0.15, duration: 0.32, gain: 0.15 }
      ],
      "sine"
    );
  }

  function playDoorCloseSound() {
    playToneSequence(
      [
        { freq: 330.0, start: 0.0, duration: 0.12, gain: 0.12 },
        { freq: 246.94, start: 0.09, duration: 0.16, gain: 0.12 }
      ],
      "sine"
    );
  }

  function playErrorBeep() {
    playToneSequence(
      [
        { freq: 260, start: 0.0, duration: 0.16, gain: 0.16 },
        { freq: 210, start: 0.18, duration: 0.24, gain: 0.16 }
      ],
      "sawtooth"
    );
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
    showToast(state.isMuted ? "効果音をミュートにしました" : "効果音をONにしました");
  }

  function updateSoundToggleUI() {
    els.btnSoundToggle.textContent = state.isMuted ? "🔇 ミュート中" : "🔊 効果音 ON";
    els.btnSoundToggle.setAttribute("aria-pressed", String(state.isMuted));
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

  function saveUsedTokens(tokensMap) {
    try {
      localStorage.setItem(STORAGE_KEYS.USED_TOKENS, JSON.stringify(tokensMap));
    } catch (err) {
      console.error("Failed to save used tokens:", err);
    }
  }

  /* --------------------------------------------------------------------------
     Data Lookups & Locker Rendering
     -------------------------------------------------------------------------- */
  function getLockerById(lockerId) {
    if (!state.db) return null;
    return state.db.lockers.find((l) => l.id === lockerId) || null;
  }

  function getCurrentLocker() {
    return getLockerById(state.currentLockerId);
  }

  function getOrdersForCurrentLocker() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    return orders.filter(
      (o) => o.lid === state.currentLockerId && o.status !== "completed" && !usedTokens[o.tk]
    );
  }

  function renderLockerSelector() {
    if (!state.db) return;
    els.lockerSelector.innerHTML = "";

    state.db.lockers.forEach((locker) => {
      const opt = document.createElement("option");
      opt.value = locker.id;
      opt.textContent = `${locker.id}: ${locker.name}`;
      if (locker.id === state.currentLockerId) {
        opt.selected = true;
      }
      els.lockerSelector.appendChild(opt);
    });

    const current = getCurrentLocker();
    els.terminalAddress.textContent = current ? `📍 ${current.address}` : "";
  }

  function syncArrivedFlights() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    const now = Date.now();
    let changed = false;

    const updated = orders.map((order) => {
      if (order.status === "delivering" && !usedTokens[order.tk] && order.etaAt) {
        const etaMs = new Date(order.etaAt).getTime();
        if (etaMs > 0 && now >= etaMs) {
          changed = true;
          return {
            ...order,
            status: "stored",
            arrivedAt: new Date(now).toISOString()
          };
        }
      }
      return order;
    });

    if (changed) {
      saveOrders(updated);
    }
    return changed;
  }

  function renderLockerGrid() {
    syncArrivedFlights();
    const locker = getCurrentLocker();
    if (!locker) return;

    const boxCount = locker.boxCount || 6;
    const activeOrders = getOrdersForCurrentLocker();
    const waitingArrivalCount = activeOrders.filter(
      (o) => o.status === "pending" || o.status === "delivering"
    ).length;
    els.deliveringCountBadge.textContent = String(waitingArrivalCount);

    // Map box number -> latest active order in that box
    const boxOrderMap = new Map();
    for (let i = activeOrders.length - 1; i >= 0; i -= 1) {
      const ord = activeOrders[i];
      boxOrderMap.set(Number(ord.box), ord);
    }

    els.lockerGrid.innerHTML = "";

    for (let b = 1; b <= boxCount; b += 1) {
      const isOpen = Boolean(state.openBoxSession && Number(state.openBoxSession.box) === b);
      const localOrder = boxOrderMap.get(b) || null;

      let stateClass = "state-empty";
      let ledClass = "led-empty";
      let statusLabel = "空き";
      let metaText = "荷物は入っていません";
      let parcelText = "";

      if (isOpen) {
        stateClass = "state-open";
        ledClass = "led-open";
        statusLabel = "開錠中";
        metaText = `${state.openBoxSession.payload.sm}（${state.openBoxSession.payload.cnt}点）`;
        parcelText = `お荷物（${state.openBoxSession.payload.cnt}点）`;
      } else if (localOrder && localOrder.status === "stored") {
        stateClass = "state-stored";
        ledClass = "led-stored";
        statusLabel = "荷物格納中";
        metaText = `${localOrder.sm}（${localOrder.cnt}点）`;
        parcelText = "格納済み";
      } else if (localOrder && localOrder.status === "delivering") {
        stateClass = "state-delivering";
        ledClass = "led-delivering";
        statusLabel = "配達中";
        metaText = `ドローン飛行中… ${localOrder.sm}`;
      } else if (localOrder && localOrder.status === "pending") {
        stateClass = "state-delivering";
        ledClass = "led-delivering";
        statusLabel = "準備中";
        metaText = `スーパー積み込み待ち… ${localOrder.sm}`;
      }

      const unit = document.createElement("div");
      unit.className = `locker-unit ${stateClass}`;
      unit.dataset.box = String(b);
      unit.innerHTML = `
        <div class="locker-cavity" aria-hidden="${!isOpen}">
          <span class="cavity-label tabular-nums">Box #${b}</span>
          ${
            isOpen || (localOrder && localOrder.status === "stored")
              ? `<div class="cavity-parcel">
                  <span class="cavity-parcel-icon">📦</span>
                  <span class="cavity-parcel-text">${escapeHtml(parcelText || "お荷物")}</span>
                </div>`
              : ""
          }
        </div>
        <div class="locker-door">
          <div class="door-header">
            <span class="box-number tabular-nums">Box #${b}</span>
            <span class="led-dot ${ledClass}" aria-hidden="true"></span>
          </div>
          <div>
            <span class="door-status-badge">${escapeHtml(statusLabel)}</span>
          </div>
          <div class="door-meta">${escapeHtml(metaText)}</div>
        </div>
      `;

      els.lockerGrid.appendChild(unit);
    }
  }

  /* --------------------------------------------------------------------------
     Demo Action: Drone Arrival
     -------------------------------------------------------------------------- */
  function triggerDroneArrival() {
    const orders = loadOrders();
    const usedTokens = loadUsedTokens();
    const nowIso = new Date().toISOString();
    let arrivedCount = 0;

    const updated = orders.map((order) => {
      if (
        order.lid === state.currentLockerId &&
        (order.status === "delivering" || order.status === "pending") &&
        !usedTokens[order.tk]
      ) {
        arrivedCount += 1;
        return {
          ...order,
          status: "stored",
          launchedAt: order.launchedAt || nowIso,
          arrivedAt: nowIso
        };
      }
      return order;
    });

    if (arrivedCount === 0) {
      showToast("配達中・準備中の注文はありません（別端末QRはそのまま読み取り可能です）");
      return;
    }

    saveOrders(updated);
    renderLockerGrid();
    playArrivalChime();
    showToast(`🚁 ドローンが到着しました！${arrivedCount}件の荷物を「荷物格納中」にしました`);
  }

  /* --------------------------------------------------------------------------
     QR Verification & Unlock Flow
     -------------------------------------------------------------------------- */
  function parseQrPayload(rawText) {
    if (!rawText || typeof rawText !== "string") {
      return { ok: false, error: "QRコードの内容が空です。" };
    }

    const trimmed = rawText.trim();
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        error: "本システムの開錠用QRコードではありません（JSON形式を読み取れませんでした）。"
      };
    }

    if (!data || typeof data !== "object") {
      return { ok: false, error: "QRコードのデータ形式が不正です。" };
    }

    const boxNum = Number(data.box);
    const cntNum = Number(data.cnt);

    if (
      !data.oid ||
      !data.lid ||
      !Number.isInteger(boxNum) ||
      boxNum < 1 ||
      boxNum > 6 ||
      !data.sm ||
      !Number.isFinite(cntNum) ||
      !data.tk
    ) {
      return {
        ok: false,
        error: "開錠に必要な注文情報（oid / lid / box / sm / cnt / tk）が不足しています。"
      };
    }

    return {
      ok: true,
      payload: {
        oid: String(data.oid),
        lid: String(data.lid),
        box: boxNum,
        sm: String(data.sm),
        cnt: cntNum,
        pin: data.pin ? String(data.pin) : "",
        tk: String(data.tk)
      }
    };
  }

  function processUnlockPayload(payload) {
    clearFeedback();

    // 1. Check whether QR belongs to this locker terminal
    if (payload.lid !== state.currentLockerId) {
      const targetLocker = getLockerById(payload.lid);
      const targetName = targetLocker ? targetLocker.name : payload.lid;
      playErrorBeep();
      showFeedback(
        "error",
        `設置場所が異なります。この荷物は『${targetName}』のBox #${payload.box}宛てです`
      );
      return false;
    }

    // 2. Check duplicate / already-used token
    const usedTokens = loadUsedTokens();
    if (usedTokens[payload.tk]) {
      playErrorBeep();
      showFeedback("error", "このQRコードはすでに受取済み（開錠済み）です");
      return false;
    }

    // 3. Valid QR -> Record token as used immediately to block double-unlock
    usedTokens[payload.tk] = {
      oid: payload.oid,
      lid: payload.lid,
      box: payload.box,
      usedAt: new Date().toISOString()
    };
    saveUsedTokens(usedTokens);

    // 4. Open the specific Box with 3D animation + Web Audio chime
    state.openBoxSession = {
      box: payload.box,
      payload
    };

    renderLockerGrid();
    playUnlockChime();

    // Scroll cabinet into view so user clearly sees the 3D swinging door
    els.lockerCabinet.scrollIntoView({ behavior: "smooth", block: "center" });

    // Show unlock completion modal shortly after door starts swinging open
    const locker = getCurrentLocker();
    els.unlockModalBox.textContent = `Box #${payload.box}`;
    els.unlockModalTitle.textContent = `Box #${payload.box} が開きました！`;
    els.unlockDetailLocker.textContent = locker ? `${locker.id}: ${locker.name}` : payload.lid;
    els.unlockDetailSm.textContent = payload.sm;
    els.unlockDetailOid.textContent = payload.oid;
    els.unlockDetailCnt.textContent = `${payload.cnt}点`;

    setTimeout(() => {
      if (state.openBoxSession && state.openBoxSession.box === payload.box) {
        els.unlockModal.hidden = false;
      }
    }, 520);

    return true;
  }

  async function handleDecodedQrText(rawText) {
    if (state.scanLocked) return;
    state.scanLocked = true;

    const parsed = parseQrPayload(rawText);
    if (!parsed.ok) {
      playErrorBeep();
      showFeedback("error", parsed.error);
      setTimeout(() => {
        state.scanLocked = false;
      }, 1500);
      return;
    }

    const unlocked = processUnlockPayload(parsed.payload);
    if (unlocked) {
      await stopCamera();
    } else {
      // Allow scanning another QR after short cooldown
      setTimeout(() => {
        state.scanLocked = false;
      }, 1800);
    }
  }

  function completePickupAndCloseDoor() {
    const session = state.openBoxSession;
    els.unlockModal.hidden = true;

    if (session) {
      // Mark matching order in localStorage as completed if it exists
      const orders = loadOrders();
      let changed = false;
      const updated = orders.map((ord) => {
        if (ord.tk === session.payload.tk || ord.oid === session.payload.oid) {
          changed = true;
          return { ...ord, status: "completed", completedAt: new Date().toISOString() };
        }
        return ord;
      });
      if (changed) {
        saveOrders(updated);
      }

      const closedBoxNum = session.box;
      state.openBoxSession = null;
      state.scanLocked = false;
      renderLockerGrid();
      playDoorCloseSound();
      showFeedback("success", `Box #${closedBoxNum} の扉を閉め、お受け取りが完了しました。ご利用ありがとうございました！`);
    } else {
      state.scanLocked = false;
    }
  }

  /* --------------------------------------------------------------------------
     Camera QR Scanning (html5-qrcode)
     -------------------------------------------------------------------------- */
  async function startCamera() {
    if (state.cameraRunning) return;
    clearFeedback();

    if (typeof window.Html5Qrcode !== "function") {
      showFeedback(
        "error",
        "QR読み取りライブラリ（html5-qrcode）の読み込みに失敗しました。通信環境を確認して再読み込みしてください。"
      );
      return;
    }

    // Unlock audio context on user gesture so chime plays cleanly after camera scan
    getAudioContext();

    els.cameraStage.hidden = false;
    els.cameraStatus.textContent = "カメラを起動しています…（カメラの使用許可を求められた場合は「許可」を押してください）";
    els.btnStartCamera.hidden = true;
    els.btnStopCamera.hidden = false;

    const scanConfig = {
      fps: 10,
      qrbox: (viewfinderWidth, viewfinderHeight) => {
        const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
        const boxSize = Math.max(180, Math.min(280, Math.floor(minEdge * 0.72)));
        return { width: boxSize, height: boxSize };
      },
      aspectRatio: 1.0
    };

    try {
      if (!state.html5QrCode) {
        state.html5QrCode = new window.Html5Qrcode("qr-reader");
      }

      // First try rear camera (ideal for smartphones)
      try {
        await state.html5QrCode.start(
          { facingMode: "environment" },
          scanConfig,
          (decodedText) => {
            handleDecodedQrText(decodedText);
          },
          () => {
            // Ignore per-frame decode misses
          }
        );
      } catch (envErr) {
        // Fallback for PC webcams or devices without an environment-facing constraint
        const cameras = await window.Html5Qrcode.getCameras();
        if (!cameras || cameras.length === 0) {
          throw envErr;
        }
        const preferred =
          cameras.find((c) => /back|rear|environment/i.test(c.label)) || cameras[0];
        await state.html5QrCode.start(
          preferred.id,
          scanConfig,
          (decodedText) => {
            handleDecodedQrText(decodedText);
          },
          () => {}
        );
      }

      state.cameraRunning = true;
      state.scanLocked = false;
      els.cameraStatus.textContent = "枠内に開錠用QRコードをかざしてください";
    } catch (err) {
      console.error("Camera start error:", err);
      state.cameraRunning = false;
      els.cameraStage.hidden = true;
      els.btnStartCamera.hidden = false;
      els.btnStopCamera.hidden = true;

      let reason = "カメラを起動できませんでした。";
      if (!window.isSecureContext) {
        reason = "カメラ機能はHTTPS環境またはlocalhostでのみ利用できます。";
      } else if (err && /NotAllowedError|Permission/i.test(String(err))) {
        reason = "カメラの使用が許可されませんでした。ブラウザ設定でカメラを許可するか、下の代替開錠をご利用ください。";
      } else if (err && /NotFoundError|Requested device not found/i.test(String(err))) {
        reason = "カメラが見つかりませんでした。下の「QR画像読取」「6桁PIN入力」「QRテキスト」をお試しください。";
      }
      showFeedback("warning", reason);
    }
  }

  async function stopCamera() {
    if (state.html5QrCode && state.cameraRunning) {
      try {
        await state.html5QrCode.stop();
        await state.html5QrCode.clear();
      } catch (err) {
        console.warn("Camera stop warning:", err);
      }
    }
    state.cameraRunning = false;
    els.cameraStage.hidden = true;
    els.btnStartCamera.hidden = false;
    els.btnStopCamera.hidden = true;
  }

  /* --------------------------------------------------------------------------
     Fallback 1: QR Image File Upload (scanFile)
     -------------------------------------------------------------------------- */
  async function handleFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    clearFeedback();
    getAudioContext();

    if (typeof window.Html5Qrcode !== "function") {
      showFeedback("error", "QR読み取りライブラリが読み込まれていません。");
      return;
    }

    els.qrFileStatus.textContent = `解析中: ${file.name} ...`;

    try {
      if (!state.fileScanner) {
        state.fileScanner = new window.Html5Qrcode("qr-file-scanner-hidden");
      }
      const decodedText = await state.fileScanner.scanFile(file, false);
      els.qrFileStatus.textContent = `読み取り成功: ${file.name}`;
      state.scanLocked = false;
      await handleDecodedQrText(decodedText);
    } catch (err) {
      console.error("scanFile error:", err);
      els.qrFileStatus.textContent = "QRコードを検出できませんでした。鮮明なQR画像を選択してください。";
      playErrorBeep();
      showFeedback("error", "選択した画像からQRコードを読み取れませんでした。注文画面の「QR画像を保存」で作成した画像をお試しください。");
    } finally {
      event.target.value = "";
    }
  }

  /* --------------------------------------------------------------------------
     Fallback 2: 6-digit PIN Entry (Same-browser Orders)
     -------------------------------------------------------------------------- */
  function handlePinSubmit(event) {
    event.preventDefault();
    clearFeedback();
    getAudioContext();

    const rawPin = els.pinInput.value.replace(/\s+/g, "").trim();
    if (!/^\d{6}$/.test(rawPin)) {
      playErrorBeep();
      showFeedback("warning", "6桁の半角数字でPINコードを入力してください。");
      return;
    }

    const orders = loadOrders();
    const matched = orders.find((o) => String(o.pin) === rawPin);

    if (!matched) {
      playErrorBeep();
      showFeedback(
        "error",
        "該当するPINコードの注文がこのブラウザ内に見つかりません。別端末で注文した場合は「カメラ読取」または「QRテキスト」をご利用ください。"
      );
      return;
    }

    const payload = {
      oid: matched.oid,
      lid: matched.lid,
      box: Number(matched.box),
      sm: matched.sm,
      cnt: Number(matched.cnt),
      pin: matched.pin,
      tk: matched.tk
    };

    const ok = processUnlockPayload(payload);
    if (ok) {
      els.pinInput.value = "";
    }
  }

  /* --------------------------------------------------------------------------
     Fallback 3: Direct QR JSON Text Paste
     -------------------------------------------------------------------------- */
  async function handleQrTextSubmit(event) {
    event.preventDefault();
    getAudioContext();
    const text = els.qrTextInput.value.trim();
    if (!text) {
      showFeedback("warning", "QRコードのJSONテキストを貼り付けてください。");
      return;
    }
    state.scanLocked = false;
    await handleDecodedQrText(text);
    if (state.openBoxSession) {
      els.qrTextInput.value = "";
    }
  }

  /* --------------------------------------------------------------------------
     Fallback Tabs Switching
     -------------------------------------------------------------------------- */
  function switchFallbackTab(tabName) {
    els.fallbackTabs.forEach((btn) => {
      const active = btn.dataset.ftab === tabName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    els.fpanelFile.hidden = tabName !== "file";
    els.fpanelPin.hidden = tabName !== "pin";
    els.fpanelText.hidden = tabName !== "text";
  }

  /* --------------------------------------------------------------------------
     Event Listeners & Initialization
     -------------------------------------------------------------------------- */
  function bindEvents() {
    els.lockerSelector.addEventListener("change", () => {
      state.currentLockerId = els.lockerSelector.value;
      state.openBoxSession = null;
      els.unlockModal.hidden = true;
      clearFeedback();
      renderLockerSelector();
      renderLockerGrid();
      const locker = getCurrentLocker();
      if (locker) {
        showToast(`端末設置場所を「${locker.name}」に切り替えました`);
      }
    });

    els.btnSoundToggle.addEventListener("click", toggleSound);
    els.btnDroneArrive.addEventListener("click", triggerDroneArrival);

    els.btnResetUsedTokens.addEventListener("click", () => {
      if (!window.confirm("開錠済み（使用済み）QRトークンの記録をリセットしますか？\n同じQRコードで再度開錠テストができるようになります。")) {
        return;
      }
      saveUsedTokens({});
      clearFeedback();
      renderLockerGrid();
      showToast("使用済みトークン履歴をリセットしました");
    });

    els.btnStartCamera.addEventListener("click", startCamera);
    els.btnStopCamera.addEventListener("click", stopCamera);

    els.fallbackTabs.forEach((btn) => {
      btn.addEventListener("click", () => switchFallbackTab(btn.dataset.ftab));
    });

    els.qrFileInput.addEventListener("change", handleFileUpload);
    els.pinForm.addEventListener("submit", handlePinSubmit);
    els.qrTextForm.addEventListener("submit", handleQrTextSubmit);

    els.btnCompletePickup.addEventListener("click", completePickupAndCloseDoor);

    // Sync locker visual automatically if orders are created in another tab of the same browser
    window.addEventListener("storage", () => {
      renderLockerGrid();
    });

    window.addEventListener("beforeunload", () => {
      if (state.cameraRunning) {
        stopCamera();
      }
    });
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

      // Determine initial locker from ?locker=L0X query param or default to first locker
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get("locker");
      const matched = requestedId ? getLockerById(requestedId) : null;
      state.currentLockerId = matched ? matched.id : state.db.lockers[0].id;

      renderLockerSelector();
      renderLockerGrid();

      // Periodically finalize test flights whose ETA has elapsed
      setInterval(() => {
        if (syncArrivedFlights()) {
          renderLockerGrid();
          playArrivalChime();
          showToast("🚁 ドローンが到着し、荷物をロッカーへ格納しました！");
        }
      }, 500);
    } catch (err) {
      console.error("Failed to load ./data/db.json:", err);
      showGlobalError(
        "データベース（./data/db.json）の読み込みに失敗しました。ローカルサーバーまたはGitHub Pages経由でアクセスしてください。"
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
