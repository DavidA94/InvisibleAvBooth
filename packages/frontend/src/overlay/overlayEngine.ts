/**
 * Imperative overlay engine — no React state, no effects, no re-renders.
 * Owns all DOM manipulation, socket connection, measurement, and animations.
 */
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import type { LowerThirdItem, LowerThirdState, AnimationPhase, PageBreakdown, VerseData } from "@invisible-av-booth/shared";
import {
  STO_LOWER_THIRD_SHOW,
  STO_LOWER_THIRD_DISMISS,
  STO_LOWER_THIRD_PUSH_UP,
  STO_LOWER_THIRD_PAGE,
  STO_LOWER_THIRD_STATE,
  STO_LOWER_THIRD_MEASURE,
  STO_LOWER_THIRD_FORCE_CLEAR,
  OTS_LOWER_THIRD_PHASE,
  OTS_LOWER_THIRD_RESOLUTION,
  OTS_LOWER_THIRD_PAGES,
} from "@invisible-av-booth/shared";
import { measureScripture } from "./measureScripture";

const DISCONNECT_TIMEOUT_MS = 15000;
const HEARTBEAT_INTERVAL_MS = 5000;
const PUSH_HEIGHT_SPEED = 120;
const PUSH_TEXT_SPEED = 240;

let socket: Socket | null = null;
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let measureAbort: AbortController | null = null;
let currentItem: LowerThirdItem | null = null;
let currentPhase: AnimationPhase = "hidden";

// DOM references
let wrapper: HTMLDivElement | null = null;
let jail: HTMLElement | null = null;
let resizeTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounce for re-reporting size: OBS fires many resize events while a source is being resized. */
const RESIZE_REPORT_DEBOUNCE_MS = 500;

/**
 * Send the overlay's actual size to the backend (Req 2.4, 2.8). Sent on connect and again after the
 * viewport settles at a new size, so changing the browser source in OBS updates the dashboard status
 * and app.log without a reconnect.
 */
function reportResolution(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  socket?.emit(OTS_LOWER_THIRD_RESOLUTION, { width, height, isCorrect: width === 1920 && height === 1080 });
}

function handleResize(): void {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    if (socket?.connected) reportResolution();
  }, RESIZE_REPORT_DEBOUNCE_MS);
}

export function initOverlay(root: HTMLElement): void {
  document.documentElement.classList.add("overlay-active");
  jail = root.querySelector(".aspect-ratio-jail");

  // Build the wrapper structure
  wrapper = document.createElement("div");
  wrapper.className = "br-wrapper br-phase--hidden";
  wrapper.innerHTML = `
    <div class="br-rhombus-wrapper">
      <div class="br-rhombus"></div>
    </div>
    <div class="br-plate">
      <div class="br-content-track">
        <div class="br-content"></div>
      </div>
    </div>
  `;
  root.querySelector(".lower-third-container")!.appendChild(wrapper);

  // Listen for animation end
  wrapper.addEventListener("animationend", handleAnimationEnd);
  window.addEventListener("resize", handleResize);

  document.fonts.ready.then(() => {
    connectSocket();
  });
}

export function destroyOverlay(): void {
  document.documentElement.classList.remove("overlay-active");
  window.removeEventListener("resize", handleResize);
  if (resizeTimer) {
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  if (disconnectTimer) {
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
  }
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  measureAbort?.abort();
}

// ── Socket ──────────────────────────────────────────────────────────────────

function connectSocket(): void {
  if (socket) return;
  socket = io("/overlay", { transports: ["websocket"], reconnection: true, reconnectionDelay: 1000, reconnectionDelayMax: 8000 });

  socket.on("connect", () => {
    if (disconnectTimer) {
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
    reportResolution();
    window.parent.postMessage({ type: "overlay-ready" }, "*");
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    heartbeatInterval = setInterval(() => window.parent.postMessage({ type: "overlay-heartbeat" }, "*"), HEARTBEAT_INTERVAL_MS);
    sendLog("info", "Overlay connected");
  });

  socket.on("disconnect", () => {
    startDisconnectTimer();
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
    sendLog("warn", "Overlay disconnected");
  });

  socket.on(STO_LOWER_THIRD_STATE, (state: LowerThirdState & { skipEntrance?: boolean }) => {
    if (state.phase === "dismissing" || state.phase === "hidden") {
      hide();
      reportPhase("hidden");
    } else if (state.active && state.skipEntrance) {
      showImmediate(state.active);
      reportPhase("visible");
    } else if (state.active && state.phase === "showing") {
      show(state.active);
    }
  });

  socket.on(STO_LOWER_THIRD_SHOW, (data: { item: LowerThirdItem; skipEntrance?: boolean }) => {
    measureAbort?.abort();
    if (data.skipEntrance) {
      showImmediate(data.item);
      reportPhase("visible");
    } else {
      show(data.item);
    }
  });

  socket.on(STO_LOWER_THIRD_DISMISS, () => {
    dismiss();
  });

  socket.on(STO_LOWER_THIRD_PUSH_UP, (data: { item: LowerThirdItem }) => {
    measureAbort?.abort();
    pushUp(data.item);
  });

  socket.on(STO_LOWER_THIRD_PAGE, (data: { page: number }) => {
    if (currentItem?.pages) {
      currentItem = { ...currentItem, pages: { ...currentItem.pages, currentPage: data.page } };
      pushVerses(currentItem);
    }
  });

  socket.on(STO_LOWER_THIRD_FORCE_CLEAR, () => {
    hide();
    reportPhase("hidden");
  });

  socket.on(STO_LOWER_THIRD_MEASURE, (data: { itemId: string; verses: VerseData[]; reference: string }) => {
    measureAbort?.abort();
    const abort = new AbortController();
    measureAbort = abort;
    measureScripture(data.verses, abort.signal)
      .then((pages) => {
        if (!abort.signal.aborted) socket!.emit(OTS_LOWER_THIRD_PAGES, { itemId: data.itemId, pages });
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          const fallback: PageBreakdown = {
            totalPages: 1,
            currentPage: 1,
            pages: [{ pageNumber: 1, startVerse: data.verses[0]?.verseNumber ?? 1, endVerse: data.verses[data.verses.length - 1]?.verseNumber ?? 1 }],
            useWideWidth: false,
          };
          socket!.emit(OTS_LOWER_THIRD_PAGES, { itemId: data.itemId, pages: fallback });
        }
      });
  });
}

// ── Animations ──────────────────────────────────────────────────────────────

/**
 * Wide width is a per-item decision made by measurement (Req 6.9). Applied by every path that puts an
 * item on screen: `show`, `showImmediate`, and `pushUp` (Req 6.17). `pushUp` used to skip it, so a wide
 * scripture pushed over a narrow one kept the narrow plate while its height was measured for the wide
 * one. That went unnoticed until Verse Stepping, where every step is a push-up between items whose
 * widths can differ (a long Extra Verse measured wide, then back to a narrow planned page).
 */
function applyPlateWidth(item: LowerThirdItem): void {
  if (item.pages?.useWideWidth) {
    wrapper!.classList.add("br-wrapper--wide");
  } else {
    wrapper!.classList.remove("br-wrapper--wide");
  }
}

function show(item: LowerThirdItem): void {
  currentItem = item;
  currentPhase = "showing";
  sendLog("info", `show() called: pages=${JSON.stringify(item.pages?.useWideWidth)}, type=${item.type}`);
  applyPlateWidth(item);
  const height = measureItemHeight(item);
  setWrapperVars(height);
  setContent(getContentElement(), item);
  wrapper!.style.height = `${height}px`;
  setPhaseClass("showing");
  reportPhase("showing");
}

function showImmediate(item: LowerThirdItem): void {
  currentItem = item;
  currentPhase = "visible";
  applyPlateWidth(item);
  setContent(getContentElement(), item);
  requestAnimationFrame(() => {
    const height = measureItemHeight(item);
    if (height > 0) {
      setWrapperVars(height);
      wrapper!.style.height = `${height}px`;
    }
    setPhaseClass("visible");
  });
}

function dismiss(): void {
  currentPhase = "dismissing";
  setPhaseClass("dismissing");
  reportPhase("dismissing");
}

function hide(): void {
  currentItem = null;
  currentPhase = "hidden";
  setPhaseClass("hidden");
}

function pushUp(newItem: LowerThirdItem): void {
  const track = wrapper!.querySelector(".br-content-track") as HTMLElement;
  const oldContent = track.querySelector(".br-content") as HTMLElement;

  const newContentEl = document.createElement("div");
  newContentEl.className = "br-content";
  setContent(newContentEl, newItem);

  const spacer = document.createElement("div");
  spacer.className = "br-push-spacer";
  oldContent.appendChild(spacer);
  // Measured BEFORE the width changes: the distance the old text travels is its height at the old width.
  const distanceToMove = oldContent.getBoundingClientRect().height;

  // The width snaps at the start of the push (it is not animated). Animating width and height together
  // makes the text rewrap every frame; a snap while the old text is already sliding out is barely visible.
  applyPlateWidth(newItem);
  track.appendChild(newContentEl);
  const newHeight = measureItemHeight(newItem);

  animatePush({
    track,
    newHeight,
    distanceToMove,
    onCleanup: () => {
      oldContent.remove();
      currentItem = newItem;
    },
  });
}

function pushVerses(newItem: LowerThirdItem): void {
  const contentEl = getContentElement();
  const versesContainer = contentEl.querySelector(".br-verses") as HTMLElement;
  if (!versesContainer) {
    pushUp(newItem);
    return;
  }

  const content = newItem.content as { formattedReference: string; verses: { verseNumber: number; text: string }[] };
  const currentPage = newItem.pages?.currentPage ?? 1;
  const pageInfo = newItem.pages?.pages[currentPage - 1];
  const verses = pageInfo
    ? content.verses.filter((verse) => verse.verseNumber >= pageInfo.startVerse && verse.verseNumber <= pageInfo.endVerse)
    : content.verses;

  let versesHtml = "";
  for (const verse of verses) {
    const cls = verse.verseNumber === 0 ? "br-verse br-verse--zero" : "br-verse";
    const prefix = verse.verseNumber > 0 ? `<span class="br-verse-num">${verse.verseNumber}. </span>` : "";
    versesHtml += `<p class="${cls}">${prefix}${escapeHtml(verse.text)}</p>`;
  }

  const track = document.createElement("div");
  track.style.cssText = "display:flex;flex-direction:column;will-change:transform;";

  const oldVersesClone = versesContainer.cloneNode(true) as HTMLElement;
  track.appendChild(oldVersesClone);

  const spacer = document.createElement("div");
  spacer.className = "br-push-spacer";
  track.appendChild(spacer);

  const newVersesEl = document.createElement("div");
  newVersesEl.className = "br-verses";
  newVersesEl.innerHTML = versesHtml;
  track.appendChild(newVersesEl);

  versesContainer.innerHTML = "";
  versesContainer.style.overflow = "hidden";
  versesContainer.appendChild(track);

  const distanceToMove = oldVersesClone.getBoundingClientRect().height + spacer.getBoundingClientRect().height;
  const newVersesHeight = newVersesEl.getBoundingClientRect().height;
  const heightDelta = newVersesHeight - oldVersesClone.getBoundingClientRect().height;
  const newWrapperHeight = wrapper!.getBoundingClientRect().height + heightDelta;

  animatePush({
    track,
    newHeight: newWrapperHeight,
    distanceToMove,
    onCleanup: () => {
      versesContainer.innerHTML = versesHtml;
      versesContainer.style.overflow = "";
      currentItem = newItem;
    },
  });
}

interface AnimatePushOptions {
  track: HTMLElement;
  newHeight: number;
  distanceToMove: number;
  onCleanup: () => void;
}

function animatePush({ track, newHeight, distanceToMove, onCleanup }: AnimatePushOptions): void {
  const oldHeight = wrapper!.getBoundingClientRect().height;
  const delta = Math.abs(newHeight - oldHeight);

  wrapper!.style.setProperty("--wrapper-height", `${oldHeight}px`);
  wrapper!.style.setProperty("--new-wrapper-height", `${newHeight}px`);

  const heightDuration = delta > 0 ? delta / PUSH_HEIGHT_SPEED : 0;
  const transformDuration = heightDuration > 0 ? heightDuration : distanceToMove / PUSH_TEXT_SPEED;

  wrapper!.style.setProperty("--push-height-duration", `${heightDuration}s`);
  wrapper!.style.setProperty("--push-transform-duration", `${transformDuration}s`);

  setPhaseClass("pushing");
  void wrapper!.offsetHeight;

  wrapper!.style.height = `${newHeight}px`;
  track.style.transition = `transform ${transformDuration}s var(--lt-easing-push, linear)`;
  track.style.transform = `translateY(-${distanceToMove}px)`;

  currentPhase = "showing";
  reportPhase("showing");

  const cleanup = (): void => {
    track.removeEventListener("transitionend", cleanup);
    track.style.transition = "";
    track.style.transform = "";
    setPhaseClass("visible");
    wrapper!.style.height = `${newHeight}px`;
    setWrapperVars(newHeight);
    onCleanup();
    currentPhase = "visible";
    reportPhase("visible");
  };
  track.addEventListener("transitionend", cleanup, { once: true });
}

// ── DOM Helpers ─────────────────────────────────────────────────────────────

const PHASE_CLASSES = ["br-phase--hidden", "br-phase--showing", "br-phase--visible", "br-phase--dismissing", "br-phase--pushing"];

function setPhaseClass(phase: string): void {
  for (const cls of PHASE_CLASSES) {
    wrapper!.classList.remove(cls);
  }
  wrapper!.classList.add(`br-phase--${phase}`);
}

function getContentElement(): HTMLElement {
  return wrapper!.querySelector(".br-content") as HTMLElement;
}

function setContent(element: HTMLElement, item: LowerThirdItem): void {
  element.innerHTML = buildContentHtml(item);
}

function buildContentHtml(item: LowerThirdItem): string {
  switch (item.type) {
    case "Title": {
      const content = item.content as { title: string };
      return `<p class="br-text br-text--title">${escapeHtml(content.title)}</p>`;
    }
    case "TitleSubtitle": {
      const content = item.content as { title: string; subtitle: string };
      return `<p class="br-text br-text--title">${escapeHtml(content.title)}</p><p class="br-text br-text--subtitle">${escapeHtml(content.subtitle)}</p>`;
    }
    case "Scripture": {
      const content = item.content as { formattedReference: string; verses: VerseData[] };
      const currentPage = item.pages?.currentPage ?? 1;
      const pageInfo = item.pages?.pages[currentPage - 1];
      const verses = pageInfo
        ? content.verses.filter((verse) => verse.verseNumber >= pageInfo.startVerse && verse.verseNumber <= pageInfo.endVerse)
        : content.verses;
      let html = `<p class="br-text br-text--reference">${escapeHtml(content.formattedReference)}</p><div class="br-verses">`;
      for (const verse of verses) {
        const cls = verse.verseNumber === 0 ? "br-verse br-verse--zero" : "br-verse";
        const prefix = verse.verseNumber > 0 ? `<span class="br-verse-num">${verse.verseNumber}. </span>` : "";
        html += `<p class="${cls}">${prefix}${escapeHtml(verse.text)}</p>`;
      }
      html += "</div>";
      return html;
    }
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function measureItemHeight(item: LowerThirdItem): number {
  const measurePlate = document.createElement("div");
  measurePlate.className = "br-plate";
  measurePlate.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;top:-9999px;left:0;";
  const measureContent = document.createElement("div");
  measureContent.className = "br-content";
  setContent(measureContent, item);
  measurePlate.appendChild(measureContent);

  // Must be inside a wrapper with the same width for accurate measurement
  const measureWrapper = document.createElement("div");
  measureWrapper.className = `br-wrapper br-phase--visible${item.pages?.useWideWidth ? " br-wrapper--wide" : ""}`;
  measureWrapper.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;top:-9999px;left:0;";
  measureWrapper.appendChild(measurePlate);
  jail!.appendChild(measureWrapper);

  const height = measurePlate.getBoundingClientRect().height;
  measureWrapper.remove();
  return height;
}

function setWrapperVars(height: number): void {
  if (!jail) return;
  const jailWidth = jail.getBoundingClientRect().width;
  const rhombusBaseWidth = Math.max(0.005 * jailWidth, 4);
  const slantShift = rhombusBaseWidth * 0.85;
  wrapper!.style.setProperty("--wrapper-height", `${height}px`);
  wrapper!.style.setProperty("--slant-shift", `${slantShift}px`);
  wrapper!.style.setProperty("--rhombus-base-width", `${rhombusBaseWidth}px`);
}

// ── Event Handling ──────────────────────────────────────────────────────────

function handleAnimationEnd(event: AnimationEvent): void {
  const name = event.animationName;
  if (currentPhase === "showing" && name === "br-plate-unfold") {
    currentPhase = "visible";
    setPhaseClass("visible");
    reportPhase("visible");
  } else if (currentPhase === "dismissing" && name === "br-rhombus-shrink") {
    hide();
    reportPhase("hidden");
  }
}

function reportPhase(phase: AnimationPhase): void {
  socket?.emit(OTS_LOWER_THIRD_PHASE, phase);
}

function startDisconnectTimer(): void {
  if (disconnectTimer) clearTimeout(disconnectTimer);
  disconnectTimer = setTimeout(() => {
    if (currentItem && !currentItem.autoDismissMs) {
      dismiss();
      setTimeout(() => {
        hide();
      }, 2000);
    }
  }, DISCONNECT_TIMEOUT_MS);
}

function sendLog(level: string, message: string): void {
  fetch("/api/overlay/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ level, message }]),
  }).catch(() => {});
}
