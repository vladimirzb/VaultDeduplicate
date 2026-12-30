const deadZone = 10;
const sensitivity = 0.035;
const maxSpeed = 1.8;
const initialFrameMs = 16;
const maxFrameMs = 32;

function createIndicator() {
  const indicator = document.createElement("div");
  indicator.textContent = "✥";
  indicator.setAttribute("aria-hidden", "true");
  Object.assign(indicator.style, {
    position: "fixed",
    width: "32px",
    height: "32px",
    display: "none",
    placeItems: "center",
    border: "1px solid currentColor",
    borderRadius: "50%",
    background: "var(--background)",
    color: "var(--foreground)",
    fontSize: "24px",
    lineHeight: "1",
    transform: "translate(-50%, -50%)",
    pointerEvents: "none",
    zIndex: "99999",
  });
  document.body.appendChild(indicator);
  return indicator;
}

function horizontalScroller(element: HTMLElement | null) {
  while (element) {
    const { overflowX } = window.getComputedStyle(element);
    const allowsScroll = overflowX === "auto" || overflowX === "scroll";
    if (allowsScroll && element.scrollWidth > element.clientWidth) return element;
    element = element.parentElement;
  }
  return null;
}

function scrollSpeed(distance: number) {
  const beyondAnchor = Math.abs(distance) - deadZone;
  if (beyondAnchor <= 0) return 0;
  return Math.sign(distance) * Math.min(beyondAnchor * sensitivity, maxSpeed);
}

export function enableAutoScroll() {
  const indicator = createIndicator();
  let active = false;
  let startX = 0;
  let startY = 0;
  let mouseX = 0;
  let mouseY = 0;
  let animationId = 0;
  let previousTime = 0;
  let horizontalContainer: HTMLElement | null = null;

  function updateScroll(time: number) {
    if (!active) return;
    const delta = previousTime ? Math.min(time - previousTime, maxFrameMs) : initialFrameMs;
    previousTime = time;

    window.scrollBy({ top: scrollSpeed(mouseY - startY) * delta, behavior: "instant" });
    horizontalContainer?.scrollBy({ left: scrollSpeed(mouseX - startX) * delta, behavior: "instant" });
    animationId = requestAnimationFrame(updateScroll);
  }

  function stopScroll() {
    active = false;
    previousTime = 0;
    horizontalContainer = null;
    cancelAnimationFrame(animationId);
    indicator.style.display = "none";
  }

  function handleMouseDown(event: MouseEvent) {
    if (active) {
      event.preventDefault();
      if (event.button === 1) stopScroll();
      return;
    }

    if (event.button !== 1) return;
    const element = event.target instanceof HTMLElement ? event.target : null;
    if (element?.closest("input, textarea, [contenteditable=true]")) return;

    event.preventDefault();
    active = true;
    startX = event.clientX;
    startY = event.clientY;
    mouseX = startX;
    mouseY = startY;
    horizontalContainer = horizontalScroller(element);
    indicator.style.left = `${startX}px`;
    indicator.style.top = `${startY}px`;
    indicator.style.display = "grid";
    animationId = requestAnimationFrame(updateScroll);
  }

  function cancelScroll(event: Event) {
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    stopScroll();
  }

  document.addEventListener("mousedown", handleMouseDown, true);
  document.addEventListener("mousemove", event => {
    if (!active) return;
    mouseX = event.clientX;
    mouseY = event.clientY;
  });
  document.addEventListener("click", cancelScroll, true);
  document.addEventListener("auxclick", event => {
    if (event.button === 1) event.preventDefault();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") cancelScroll(event);
  }, true);
  window.addEventListener("blur", stopScroll);
}
