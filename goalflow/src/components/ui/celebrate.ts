"use client";

/**
 * A small burst of confetti plus a cheer bubble, fired when something gets done (a habit check-in,
 * a task ticked off). Plain DOM and the Web Animations API, so it needs no library and no canvas.
 * People who ask for reduced motion get only the cheer, which fades in place.
 */

const COLORS = ["#ff6b6b", "#ffb703", "#06d6a0", "#4cc9f0", "#9b5de5", "#f15bb5", "#fb8500"];

const CHEERS = ["Nice one!", "You did it!", "Keep going!", "Great job!", "One step closer!", "Way to go!", "Proud of you!"];

let layer: HTMLDivElement | null = null;

function getLayer() {
  if (layer && document.body.contains(layer)) return layer;
  layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:60;overflow:hidden";
  document.body.appendChild(layer);
  return layer;
}

function announce(text: string) {
  let live = document.getElementById("gf-cheer-live");
  if (!live) {
    live = document.createElement("div");
    live.id = "gf-cheer-live";
    live.setAttribute("role", "status");
    live.className = "sr-only";
    document.body.appendChild(live);
  }
  live.textContent = "";
  // A fresh text node on the next frame makes screen readers read the same cheer twice in a row.
  requestAnimationFrame(() => {
    if (live) live.textContent = text;
  });
}

/** Where to burst from: the element that was used, or the middle of the screen. */
function originOf(from?: Element | null) {
  if (from) {
    const r = from.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

export function celebrate(from?: Element | null, opts: { big?: boolean; message?: string } = {}) {
  if (typeof window === "undefined") return;
  const root = getLayer();
  const { x, y } = originOf(from);
  const message: string = opts.message ?? CHEERS[Math.floor(Math.random() * CHEERS.length)]!;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const bubble = document.createElement("div");
  bubble.textContent = message;
  bubble.style.cssText = `position:absolute;left:${x}px;top:${y - 28}px;transform:translate(-50%,-100%);padding:4px 10px;border-radius:999px;font:600 13px/1.4 var(--font-sans, system-ui);color:#fff;background:linear-gradient(90deg,#f15bb5,#9b5de5);box-shadow:0 4px 14px rgb(0 0 0 / .18);white-space:nowrap`;
  root.appendChild(bubble);
  bubble
    .animate(
      reduce
        ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
        : [
            { opacity: 0, transform: "translate(-50%,-60%) scale(.7)" },
            { opacity: 1, transform: "translate(-50%,-100%) scale(1)", offset: 0.15 },
            { opacity: 1, transform: "translate(-50%,-130%) scale(1)", offset: 0.8 },
            { opacity: 0, transform: "translate(-50%,-160%) scale(.95)" },
          ],
      { duration: 1400, easing: "ease-out" },
    )
    .finished.then(() => bubble.remove(), () => bubble.remove());
  announce(message);
  if (reduce) return;

  const count = opts.big ? 90 : 34;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("span");
    const size = 5 + Math.random() * 6;
    const round = Math.random() < 0.35;
    piece.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${round ? size : size * 0.45}px;background:${COLORS[i % COLORS.length]!};border-radius:${round ? "50%" : "2px"}`;
    root.appendChild(piece);
    const angle = Math.random() * Math.PI * 2;
    const power = (opts.big ? 160 : 70) + Math.random() * (opts.big ? 260 : 110);
    const dx = Math.cos(angle) * power;
    const dy = Math.sin(angle) * power - (opts.big ? 140 : 60);
    const spin = (Math.random() - 0.5) * 900;
    piece
      .animate(
        [
          { transform: "translate(-50%,-50%) rotate(0deg)", opacity: 1 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.55 },
          { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy + 220}px)) rotate(${spin}deg)`, opacity: 0 },
        ],
        { duration: 1100 + Math.random() * 700, easing: "cubic-bezier(.2,.7,.3,1)" },
      )
      .finished.then(() => piece.remove(), () => piece.remove());
  }
}
