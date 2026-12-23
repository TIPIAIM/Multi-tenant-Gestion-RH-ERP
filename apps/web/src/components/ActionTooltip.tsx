import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type ActiveTooltip = { anchor: HTMLElement; label: string };

function findAction(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>("button, a, [role=button]");
}

function getTooltipLabel(anchor: HTMLElement, keyboard: boolean): string | null {
  // Existing navigation groups have their own collapsed-sidebar affordance.
  if (anchor.classList.contains("dashboard-nav-link")) return null;
  const explicit = anchor.dataset.tooltip;
  const nativeTitle = anchor.getAttribute("title");
  const name = anchor.getAttribute("aria-label");
  const compact = anchor.dataset.uiAction === "compact";
  const iconOnly = Boolean(anchor.querySelector("svg")) && !anchor.textContent?.trim();
  const label = explicit || (keyboard ? nativeTitle : null) ||
    ((compact || iconOnly) && !nativeTitle ? name : null);
  return label?.trim() || null;
}

/** One keyboard- and pointer-aware tooltip layer, not a component per row. */
export default function ActionTooltip() {
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let anchor: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      anchor = null;
      setActive(null);
    };
    const show = (target: EventTarget | null, keyboard: boolean) => {
      const action = findAction(target);
      if (action === anchor) return;
      hide();
      if (!action) return;
      const label = getTooltipLabel(action, keyboard);
      if (!label) return;
      anchor = action;
      timer = setTimeout(() => {
        if (action.isConnected && anchor === action) setActive({ anchor: action, label });
      }, keyboard ? 0 : 280);
    };
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "mouse" || event.pointerType === "pen") show(event.target, false);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (anchor && event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget)) return;
      if (anchor && event.target instanceof Node && anchor.contains(event.target)) hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const action = findAction(event.target);
      if (action?.matches(":focus-visible")) show(action, true);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (anchor && event.target instanceof Node && anchor.contains(event.target)) hide();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    document.addEventListener("pointerover", onPointerOver);
    document.addEventListener("pointerout", onPointerOut);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerout", onPointerOut);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  useLayoutEffect(() => {
    const element = tooltipRef.current;
    if (!active || !element) return;
    const bounds = active.anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - width - 8, bounds.left + (bounds.width - width) / 2));
    const above = bounds.top - height - 8;
    const y = Math.max(8, Math.min(window.innerHeight - height - 8, above >= 8 ? above : bounds.bottom + 8));
    element.style.left = `${x}px`;
    element.style.top = `${y}px`;
    element.style.visibility = "visible";
  }, [active]);

  if (!active || !active.anchor.isConnected) return null;
  const target = active.anchor.closest("dialog[open]") ?? document.body;
  return createPortal(
    <div className="ui-floating-tooltip" ref={tooltipRef} role="tooltip" aria-hidden="true" style={{ visibility: "hidden" }}>
      {active.label}
    </div>,
    target,
  );
}
