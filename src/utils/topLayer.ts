/**
 * Modern Web Guidance utilities:
 * 1. Feature-detected conditional polyfills for Invoker Commands & Popover API.
 * 2. Cross-browser top-layer exit animation helper using discrete display probing
 *    and `data-closing` fallback for Firefox/Safari.
 */

export function initModernWebPolyfills(): void {
  // Feature detect 'commandForElement' on HTMLButtonElement.prototype
  if (typeof HTMLButtonElement !== 'undefined' && !('commandForElement' in HTMLButtonElement.prototype)) {
    void import('invokers-polyfill');
  }

  // Feature detect 'popover' on HTMLElement.prototype
  if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
    void import('@oddbird/popover-polyfill');
  }
}

let supportsDisplayTransition: boolean | undefined;

export function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

export function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

export async function closeDialogSmoothly(dialog: HTMLDialogElement, returnValue?: string): Promise<void> {
  if (!dialog.open) return;

  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 450)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }

  if (dialog.open) {
    dialog.close(returnValue);
  }
}

export function bindSmoothDialogCancel(dialog: HTMLDialogElement, onBeforeClose?: () => void): void {
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    onBeforeClose?.();
    void closeDialogSmoothly(dialog, 'cancel');
  });
}
