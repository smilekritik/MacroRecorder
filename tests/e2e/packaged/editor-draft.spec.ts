import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import type { MacroDefinition } from '../../../packages/contracts/src/index.js';
import { test, expect } from '../harness/packaged-fixture.js';

test.setTimeout(90_000);

async function main(app: ElectronApplication) {
  const find = () => app.windows().find(page => page.url().includes('windowId=MainWindow'));
  await expect.poll(() => Boolean(find())).toBe(true);
  return find()!;
}

async function library(page: Page) {
  const result = await page.evaluate(() => window.macroRecorderApi.invoke('storage:load-library', { requestId: crypto.randomUUID() }));
  if (!result.success) throw new Error(result.error.message);
  return result.data.macros;
}

async function seed(page: Page) {
  await page.evaluate(() => window.macroRecorderApi.invoke('windows:close', { requestId: crypto.randomUUID(), windowId: 'FirstRunWindow' }));
  const [sample] = await library(page);
  if (!sample) throw new Error('Missing example macro');
  const rowIds = [randomUUID(), randomUUID()];
  const a = randomUUID();
  for (const [name, id] of [['Draft A', a], ['Draft B', randomUUID()]] as const) {
    const macro = { ...sample, folder: '', storagePath: undefined, name, id, isEnabled: false,
      events: rowIds.map((eventId, index) => ({
        id: eventId, type: 'Delay', timeMicroseconds: index * 100000, durationMicroseconds: 100000, comment: `Step ${index + 1}`,
      })),
    } as MacroDefinition;
    const result = await page.evaluate(m => window.macroRecorderApi.invoke('storage:save-macro', { requestId: crypto.randomUUID(), macro: m }), macro);
    if (!result.success) throw new Error(result.error.message);
  }
  await page.reload();
  await page.getByRole('treeitem').filter({hasText: 'Draft A'}).click();
  return { a, rowIds };
}

test('Delete follows focus and dirty navigation preserves or discards the intended draft', async ({ packagedApp }, info) => {
  const page = await main(packagedApp.app);
  const { a, rowIds } = await seed(page);
  const treeA = page.getByRole('treeitem').filter({hasText: 'Draft A'});
  const treeB = page.getByRole('treeitem').filter({hasText: 'Draft B'});
  const rows = page.getByRole('grid').getByRole('row');
  const prompt = page.getByRole('dialog', {name: 'There are unsaved changes'});
  const head = page.getByRole('button', {name: 'Macro name. Double-click to edit'});
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  await treeA.click();
  await page.keyboard.press('Delete');
  const deletion = page.getByRole('dialog', {name: 'Delete macro'});
  await expect(deletion).toContainText('Draft A');
  await deletion.getByRole('button', {name: 'Cancel'}).click();
  await expect(rows).toHaveCount(2);
  await expect(treeA).toHaveAttribute('aria-selected', 'true');
  expect(await rows.evaluateAll(items => items.map(row => row.getAttribute('data-row-id')))).toEqual(rowIds);
  await head.dblclick();
  const name = page.getByRole('textbox', {name: 'Editing macro name'});
  await name.press('Home');
  await name.press('Delete');
  await expect(name).toHaveValue('raft A');
  await name.press('Escape');
  await expect(head).toHaveText('Draft A');
  await rows.first().click();
  await page.keyboard.press('Control+c');
  await treeB.click();
  await expect(head).toHaveText('Draft B');
  await expect(prompt).toHaveCount(0);
  await treeA.click();
  await rows.first().click();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-row-id', rowIds[1]!);
  await treeB.click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', {name: 'Cancel'}).click();
  await expect(head).toHaveText('Draft A');
  await expect(treeA).toHaveAttribute('aria-selected', 'true');
  await expect(rows).toHaveCount(1);
  await treeB.click();
  await prompt.getByRole('button', {name: 'Discard changes'}).click();
  await expect(head).toHaveText('Draft B');
  await treeA.click();
  await expect(rows).toHaveCount(2);
  expect((await library(page)).find(m => m.id === a)?.events.map(e => e.id)).toEqual(rowIds);
  await rows.first().click();
  await page.keyboard.press('Delete');
  await treeB.click();
  await prompt.getByRole('button', {name: 'Save changes'}).click();
  await expect(head).toHaveText('Draft B');
  await treeA.click();
  await expect(rows).toHaveCount(1);
  await treeB.click();
  await expect(prompt).toHaveCount(0);
  const reopened = await main((await packagedApp.relaunch()).app);
  expect((await library(reopened)).find(m => m.id === a)?.events.map(e => e.id)).toEqual(rowIds.slice(1));
  await reopened.getByRole('treeitem').filter({hasText:'Draft A'}).click();
  await expect(reopened.getByRole('grid').getByRole('row')).toHaveCount(1);
  await reopened.screenshot({path:info.outputPath('reopened-saved-draft.png')});
});

test('a rejected disk write keeps the selected macro and draft until retry', async ({packagedApp}, info) => {
  const page = await main(packagedApp.app);
  const { a, rowIds } = await seed(page);
  const rows = page.getByRole('grid').getByRole('row');
  await rows.first().click();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await page.getByRole('treeitem').filter({hasText:'Draft B'}).click();
  const prompt = page.getByRole('dialog', {name: 'There are unsaved changes'});
  // Only this test's disposable portable profile is made read-only.
  const files = await fs.readdir(packagedApp.dataPath, {recursive:true});
  const relative = files.find(f => path.basename(f).toLowerCase() === 'draft a.macro.json');
  if (!relative) throw new Error('Missing isolated Draft A file: ' + files.filter(f => f.endsWith('.macro.json')).join(', '));
  const filename = path.join(packagedApp.dataPath, relative);
  const before = await fs.readFile(filename);
  await fs.chmod(filename, 0o444);
  try {
    await prompt.getByRole('button', {name: 'Save changes'}).click();
    await expect(prompt.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('treeitem').filter({hasText:'Draft A'})).toHaveAttribute('aria-selected','true');
    await expect(rows).toHaveCount(1);
    expect(await fs.readFile(filename)).toEqual(before);
    await page.screenshot({path:info.outputPath('failed-write-draft-retained.png')});
  } finally {
    await fs.chmod(filename,0o666);
  }
  await prompt.getByRole('button', {name:'Save changes'}).evaluate(button => { button.click(); button.click(); });
  await expect(prompt).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Macro name. Double-click to edit'})).toHaveText('Draft B');
  expect((await library(page)).find(m => m.id === a)?.events.map(e => e.id)).toEqual(rowIds.slice(1));
});


test('saving macro properties and the timeline preserves both writes', async ({packagedApp}) => {
  const page = await main(packagedApp.app);
  const { a, rowIds } = await seed(page);
  const rows = page.getByRole('grid').getByRole('row');
  await rows.first().click();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', {name:'Macro description. Double-click to edit'}).dblclick();
  const field = page.getByRole('textbox', {name:'Editing macro description'});
  await field.fill('Updated without saving the timeline');
  await field.press('Control+Enter');
  await expect.poll(async () => (await library(page)).find(m => m.id === a)?.description).toBe('Updated without saving the timeline');
  expect((await library(page)).find(m => m.id === a)?.events.map(e => e.id)).toEqual(rowIds);
  await page.getByRole('button', {name:'Macro description. Double-click to edit'}).dblclick();
  await field.fill('Updated alongside a timeline save');
  await field.press('Control+Enter');
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('button', {name:'Save changes'})).toBeDisabled();
  const reopened = await main((await packagedApp.relaunch()).app);
  const saved = (await library(reopened)).find(m => m.id === a);
  expect(saved?.description).toBe('Updated alongside a timeline save');
  expect(saved?.events.map(e => e.id)).toEqual(rowIds.slice(1));
});
