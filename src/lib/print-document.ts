export const PRINT_ANIMATION_EVENT = "profia:print-document";

export function printWithAnimation(label: string, print: () => void) {
  window.dispatchEvent(new CustomEvent(PRINT_ANIMATION_EVENT, { detail: { label } }));
  window.setTimeout(print, 550);
}
