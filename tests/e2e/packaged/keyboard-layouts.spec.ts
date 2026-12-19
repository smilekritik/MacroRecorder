import { test, expect } from '../harness/packaged-fixture.js';

test('keyboard form factors in the production binding map', async ({ packagedApp }, testInfo) => {
  const open = async () => {
    const ready = packagedApp.app.waitForEvent('window', {
      predicate: page => page.url().includes('windowId=BindMapWindow'),
    });
    await packagedApp.mainWindow.keyboard.press('F11');
    return ready;
  };
  const window = await open();
  const keys = window.getByTestId('bind-map-keyboard-group').getByRole('button');
  for (const [size, count] of [[100, 104], [75, 82], [60, 61]] as const) {
    const mode = window.getByRole('button', { name: size + '%', exact: true });
    if (size !== 100) await mode.click();
    await expect(mode).toHaveAttribute('aria-pressed', 'true');
    await expect(keys).toHaveCount(count);
    await expect(keys.filter({ has: window.locator('text', { hasText: /^Esc$/ }) })).toHaveCount(1);
    await expect(window.locator('[data-vk="112"]')).toHaveCount(size === 60 ? 0 : 1);
    await expect(window.locator('[data-vk="96"]')).toHaveCount(size === 100 ? 1 : 0);
    await expect(window.getByTestId('bind-map-mouse-group')).toBeVisible();
    if (size === 100) {
      const f12 = window.getByTestId('bind-map-keyboard-group').getByRole('button', { name: 'F12', exact: true });
      await expect(f12.locator('title')).toContainText('reserved by Windows for the debugger');
      await f12.click();
      await expect(window.getByRole('menu')).toContainText('reserved by Windows for the debugger');
      await window.mouse.move(1, 1);
    }
    await window.screenshot({path: testInfo.outputPath('keyboard-' + size + '.png')});
  }
  await window.reload();
  await expect(window.getByRole('button', { name: '60%', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(keys).toHaveCount(61);
  await window.getByRole('button', {name: '100%', exact:true}).click();
  await expect(keys).toHaveCount(104);
});
