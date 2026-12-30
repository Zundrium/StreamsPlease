import { expect } from '@playwright/test';

const sizes = [
  [320, 568], [360, 640], [384, 720], [390, 844], [416, 720], [464, 720], [560, 360], [640, 360], [768, 420],
  [880, 640], [900, 600], [960, 600], [1024, 420], [1024, 720], [1280, 900], [1440, 900]
];

function overlaps() {
  const elements = [...document.querySelectorAll('.app-bar button')].filter(button => button.offsetWidth);
  const controls = elements.map(button => ({ rect: button.getBoundingClientRect(), name: button.ariaLabel }));
  const issues = [];
  const index = controls.findIndex(control => control.name === 'My devices');
  if (index < 0 || !controls[index + 1]?.name?.startsWith('Room')) issues.push('My devices must be next to Room');
  for (const { rect, name } of controls) {
    if (rect.left < 0 || rect.right > innerWidth) issues.push(`Clipped ${name} at ${rect.left}–${rect.right}`);
    for (const other of controls) {
      if (other.rect === rect || other.rect.left >= rect.right || other.rect.right <= rect.left) continue;
      if (other.rect.top < rect.bottom && other.rect.bottom > rect.top) issues.push(name + ' overlaps ' + other.name);
    }
  }
  return issues;
}

export async function checkNavigation(page) {
  const cdp = await page.context().newCDPSession(page);
  const issues = [];
  try {
    for (const [width, height] of sizes) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const message of await page.evaluate(overlaps)) issues.push({ width, height, message });
    }
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.detach();
  }
  expect(issues).toEqual([]);
}
