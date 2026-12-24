import { expect, test, type Page } from '@playwright/test';

// The graph is drawn on a canvas, so these tests drive it the way a user does and
// read results from the breadcrumb, the live region, the status bar, and pixels.
const canvas = (page: Page) => page.locator('#graph-canvas');
const announcer = (page: Page) => page.locator('#graph-announcer');
const breadcrumb = (page: Page) => page.locator('#breadcrumb-bar');

async function loadJson(page: Page, value: unknown, nodeCount: number): Promise<void> {
  await page.locator('.cm-content').fill(JSON.stringify(value));
  await expect(page.locator('#status-nodes')).toHaveText(`Nodes: ${nodeCount}`);
}

/** Fit the graph, then return the canvas centre, which is the centre of a lone card. */
async function fitAndGetCentre(page: Page): Promise<{ x: number; y: number }> {
  await page.getByRole('button', { name: 'Fit graph to view' }).click();
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('Graph canvas is not visible.');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function canvasPixels(page: Page): Promise<string> {
  return canvas(page).evaluate((element) => (element as HTMLCanvasElement).toDataURL());
}

/** Whether anything at all has been drawn. */
function hasDrawing(page: Page): Promise<boolean> {
  return canvas(page).evaluate((element) => {
    const { width, height } = element as HTMLCanvasElement;
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    return context.getImageData(0, 0, width, height).data.some((channel) => channel !== 0);
  });
}

function createRecords() {
  return Array.from({ length: 150 }, (_, index) => ({
    id: index,
    details: { value: `record-${index}` },
  }));
}

test('loads the sample document and renders its graph', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle('JSON Inspector');
  await expect(page.getByRole('region', { name: 'JSON Editor' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'JSON Graph' })).toBeVisible();
  await expect(page.locator('#status-nodes')).not.toHaveText('Nodes: 0');
  await expect.poll(() => hasDrawing(page)).toBe(true);
});

test('reports invalid JSON, recovers, and toggles a graph branch', async ({ page }) => {
  await page.goto('/');

  await page.locator('.cm-content').fill('{"invalid":}');
  await expect(page.locator('#status-error')).not.toBeEmpty();
  await expect(page.locator('#status-nodes')).toHaveText('Nodes: 0');
  await expect.poll(() => hasDrawing(page)).toBe(false);

  await loadJson(page, { branch: { leaf: 1 } }, 2);
  await expect(page.locator('#status-error')).toBeEmpty();

  await canvas(page).focus();
  await page.keyboard.press('Home');
  await expect(announcer(page)).toHaveText('branch: {1 key}, expanded');
  await page.keyboard.press('Enter');
  await expect(announcer(page)).toHaveText('branch: {1 key}, collapsed');
  await page.keyboard.press('End');
  await expect(announcer(page)).toHaveText('branch: {1 key}, collapsed');

  // Only the root card is left, so a click in the middle reopens the branch.
  const centre = await fitAndGetCentre(page);
  await page.mouse.click(centre.x, centre.y);
  await page.keyboard.press('End');
  await expect(announcer(page)).toHaveText('leaf: 1');
});

test('searches graph rows and exports the graph', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => hasDrawing(page)).toBe(true);
  await page.locator('#search-input').fill('Electronics');
  await expect(page.locator('#search-counter')).toHaveText('1/1');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export graph as SVG' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.svg$/);
});

test('redraws the graph while panning and after resizing', async ({ page }) => {
  await page.goto('/');
  await loadJson(page, { records: createRecords() }, 301);
  await page.getByRole('button', { name: 'Expand all nodes' }).click();
  for (let index = 0; index < 8; index++) {
    await page.getByRole('button', { name: 'Zoom in' }).click();
  }

  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('Graph canvas is not visible.');
  const start = { x: box.x + box.width - 10, y: box.y + box.height - 10 };
  await page.mouse.move(start.x, start.y);
  await expect.poll(() => hasDrawing(page)).toBe(true);
  const before = await canvasPixels(page);
  await page.mouse.down();
  await page.mouse.move(start.x - 100, start.y - 80, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => canvasPixels(page)).not.toBe(before);
  // Releasing a drag over the graph must not select anything.
  await expect(page.locator('#status-copy')).toBeEmpty();

  const width = () => canvas(page).evaluate((element) => (element as HTMLCanvasElement).width);
  const widthBefore = await width();
  await page.setViewportSize({ width: 900, height: 650 });
  await expect.poll(width).not.toBe(widthBefore);
  await expect.poll(() => hasDrawing(page)).toBe(true);
});

test('opens the complete graph for arrays larger than the initial limit', async ({ page }) => {
  await page.goto('/');
  const records = createRecords();
  const cases: [unknown, string][] = [
    [{ records }, 'records: [150 items], collapsed'],
    [records, '[150 items], collapsed'],
  ];

  for (const [value, collapsedRow] of cases) {
    // Clear first: both documents have the same node count.
    await page.locator('.cm-content').fill('');
    await expect(page.locator('#status-nodes')).toHaveText('Nodes: 0');
    await loadJson(page, value, 301);
    await canvas(page).focus();
    await page.keyboard.press('End');
    await expect(announcer(page)).toHaveText(collapsedRow);

    await page.getByRole('button', { name: 'Expand all nodes' }).click();
    await canvas(page).focus();
    await page.keyboard.press('End');
    await expect(announcer(page)).toHaveText('value: "record-149"');
  }
});

test.describe('copying from the graph', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  const clipboard = async (page: Page) =>
    (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');

  test('formats JSON and copies the selected graph node', async ({ page }) => {
    await page.goto('/');
    await loadJson(page, { copyMe: 7, other: 8 }, 1);
    await page.locator('#btn-format').click();
    await expect(page.locator('.cm-line')).toHaveCount(4);

    const centre = await fitAndGetCentre(page);
    await page.mouse.click(centre.x, centre.y - 8);
    await expect(breadcrumb(page)).toContainText('copyMe');
    await page.keyboard.press('Control+C');
    await expect(page.locator('#status-copy')).toHaveText('Copied value.');
    await expect.poll(() => clipboard(page)).toBe('{\n  "copyMe": 7,\n  "other": 8\n}');
  });

  test('copies a row from the context menu by mouse and by keyboard', async ({ page }) => {
    await page.goto('/');
    await loadJson(page, { first: 1, second: 2 }, 1);
    const centre = await fitAndGetCentre(page);

    await page.mouse.click(centre.x, centre.y + 8, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy path' }).click();
    await expect.poll(() => clipboard(page)).toBe('$.second');
    await expect(page.getByRole('menu')).toBeHidden();

    await canvas(page).focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Copy key' }).click();
    await expect.poll(() => clipboard(page)).toBe('first');
    await expect(canvas(page)).toBeFocused();
  });
});
