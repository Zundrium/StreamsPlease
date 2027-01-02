export function dismissOutside(close: () => void, ...elements: (HTMLElement | null)[]) {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const outside = (event: Event) => {
    if (!elements.some(element => element?.contains(event.target as Node))) close();
  };
  document.addEventListener('focusin', outside, options);
  document.addEventListener('pointerdown', outside, options);
  window.addEventListener('blur', close, { signal: events.signal });
  return () => events.abort();
}
