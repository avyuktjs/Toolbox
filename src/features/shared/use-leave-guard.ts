"use client";

import { useEffect } from "react";

export const LEAVE_WARNING =
  "A job is still running. If you leave this page, it may stop before the file is ready.";

let activeGuards = 0;
let message = LEAVE_WARNING;
let installed = false;
let approved = false;

function onBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = message;
  return message;
}

function onClick(event: MouseEvent) {
  if (approved || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  const target = event.target;
  const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!anchor) return;
  if (anchor.target && anchor.target !== "_self") return;
  if (anchor.hasAttribute("download") || anchor.dataset.leaveGuard === "off") return;

  const href = anchor.getAttribute("href");
  if (!href || href.startsWith("#")) return;

  let destination: URL;
  try {
    destination = new URL(anchor.href, window.location.href);
  } catch {
    return;
  }
  if (destination.origin !== window.location.origin) return;
  // Hash links and same-route links do not leave the work behind.
  if (
    destination.pathname === window.location.pathname &&
    destination.search === window.location.search
  ) {
    return;
  }

  if (window.confirm(message)) {
    approved = true;
    window.setTimeout(() => {
      approved = false;
    }, 0);
    return;
  }

  event.preventDefault();
  event.stopPropagation();
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("beforeunload", onBeforeUnload);
  document.addEventListener("click", onClick, true);
}

function uninstall() {
  if (!installed) return;
  installed = false;
  approved = false;
  window.removeEventListener("beforeunload", onBeforeUnload);
  document.removeEventListener("click", onClick, true);
}

/**
 * Warn before closing/reloading the tab or following a same-site link while
 * long-running work is active. Browsers own the wording of the native
 * `beforeunload` prompt; in-app navigation gets our own confirm() so Next's
 * client-side router does not slip past the warning.
 *
 * Guards are counted at module level, so an upload inside the converter and
 * the conversion itself share one prompt rather than stacking dialogs.
 */
export function useLeaveGuard(active: boolean, warning = LEAVE_WARNING) {
  useEffect(() => {
    if (!active) return;

    activeGuards += 1;
    message = warning;
    install();

    return () => {
      activeGuards = Math.max(0, activeGuards - 1);
      if (activeGuards === 0) uninstall();
    };
  }, [active, warning]);
}
