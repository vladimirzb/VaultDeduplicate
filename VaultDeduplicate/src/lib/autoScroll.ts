export function enableAutoScroll() {
  let active = false;
  let startX = 0;
  let startY = 0;
  let mouseX = 0;
  let mouseY = 0;
  let animationId = 0;
  let previousTime = 0;

  let horizontalContainer: HTMLElement | null = null;

  const DEAD_ZONE = 10;
  const SENSITIVITY = 0.035;
  const MAXIMUM_SPEED = 1.8;

  // Visual anchor displayed when autoscrolling is active.
  const indicator = document.createElement("div");

  indicator.textContent = "✥";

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

  // Find the nearest horizontally scrollable container.
  function getHorizontalContainer(
    element: HTMLElement | null
  ): HTMLElement | null {
    while (element) {
      const style = window.getComputedStyle(element);

      const allowsScroll =
        style.overflowX === "auto" ||
        style.overflowX === "scroll";

      if (
        allowsScroll &&
        element.scrollWidth > element.clientWidth
      ) {
        return element;
      }

      element = element.parentElement;
    }

    return null;
  }

  // Increase scrolling speed based on distance from the anchor.
  function calculateSpeed(distance: number): number {
    if (Math.abs(distance) <= DEAD_ZONE) {
      return 0;
    }

    const speed =
      (Math.abs(distance) - DEAD_ZONE) * SENSITIVITY;

    return (
      Math.sign(distance) *
      Math.min(speed, MAXIMUM_SPEED)
    );
  }

  // Continue scrolling even when the mouse is stationary.
  function updateScroll(time: number) {
    if (!active) {
      return;
    }

    const delta = previousTime
      ? Math.min(time - previousTime, 32)
      : 16;

    previousTime = time;

    const speedX = calculateSpeed(mouseX - startX);
    const speedY = calculateSpeed(mouseY - startY);

    // Vertical scrolling moves the application page.
    window.scrollBy({
      top: speedY * delta,
      behavior: "instant",
    });

    // Horizontal scrolling moves the comparison area.
    if (horizontalContainer) {
      horizontalContainer.scrollBy({
        left: speedX * delta,
        behavior: "instant",
      });
    }

    animationId = requestAnimationFrame(updateScroll);
  }

  function stopScroll() {
    active = false;
    previousTime = 0;
    horizontalContainer = null;

    cancelAnimationFrame(animationId);

    indicator.style.display = "none";
  }

  // Activate or deactivate autoscrolling with the middle button.
  function handleMouseDown(event: MouseEvent) {
    if (active) {
      if (event.button === 1) {
        event.preventDefault();
        stopScroll();
      } else {
        event.preventDefault();
      }

      return;
    }

    if (event.button !== 1) {
      return;
    }

    const element =
      event.target instanceof HTMLElement
        ? event.target
        : null;

    // Do not interfere with editable fields.
    if (element?.closest("input, textarea, [contenteditable=true]")) {
      return;
    }

    event.preventDefault();

    active = true;

    startX = event.clientX;
    startY = event.clientY;

    mouseX = startX;
    mouseY = startY;

    horizontalContainer =
      getHorizontalContainer(element);

    indicator.style.left = `${startX}px`;
    indicator.style.top = `${startY}px`;
    indicator.style.display = "grid";

    animationId = requestAnimationFrame(updateScroll);
  }

  function handleMouseMove(event: MouseEvent) {
    if (!active) {
      return;
    }

    mouseX = event.clientX;
    mouseY = event.clientY;
  }

  function handleClick(event: MouseEvent) {
    if (active) {
      event.preventDefault();
      event.stopPropagation();

      stopScroll();
    }
  }

  function handleAuxClick(event: MouseEvent) {
    if (event.button === 1) {
      event.preventDefault();
    }
  }

  function handleKeyboard(event: KeyboardEvent) {
    if (active && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();

      stopScroll();
    }
  }

  document.addEventListener("mousedown", handleMouseDown, true);
  document.addEventListener("mousemove", handleMouseMove);
  document.addEventListener("click", handleClick, true);
  document.addEventListener("auxclick", handleAuxClick, true);
  document.addEventListener("keydown", handleKeyboard, true);

  window.addEventListener("blur", stopScroll);

  // Remove listeners if the functionality is disposed.
  return function cleanup() {
    stopScroll();

    indicator.remove();

    document.removeEventListener("mousedown", handleMouseDown, true);
    document.removeEventListener("mousemove", handleMouseMove);
    document.removeEventListener("click", handleClick, true);
    document.removeEventListener("auxclick", handleAuxClick, true);
    document.removeEventListener("keydown", handleKeyboard, true);

    window.removeEventListener("blur", stopScroll);
  };
}
