// A newcomer's first sound: open the rack, click once to allow audio, press
// play. The rack comes with a synth and a one-bar loop (graph/first-rack.ts).
//
// These pages are not told they are being tested: `navigator.webdriver` reads
// false, so the audio prompt, the tutorial, the saved copy and the synth all
// behave as they do for a person. No opt-in flag is set. The browser also keeps
// its real rule that sound needs a click first, which the suite turns off. The
// last test is the other half: a page that does say it is a test gets the rack
// it always got.
import { test as base, expect, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { fileMenuClick } from './_fixtures';

const test = base.extend<object, { launchOptions: { args?: string[] } }>({
  launchOptions: [
    async ({ launchOptions }, use) => {
      const args = (launchOptions.args ?? []).filter((a) => !a.startsWith('--autoplay-policy'));
      await use({ ...launchOptions, args: [...args, '--autoplay-policy=document-user-activation-required'] });
    },
    { scope: 'worker' },
  ],
});

// The pictures of the page in a trace are taken by running code in it, and to
// the browser that is a person's click too (see firstVisit).
test.use({ trace: { mode: 'retain-on-failure', snapshots: false } });
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

type W = {
  __patch: { nodes: Record<string, { id: string; type: string; params: Record<string, number>; data?: Record<string, unknown> }> };
  __engine?: () => { read(node: unknown, key: string): unknown } | null;
};

const nodeIds = (page: Page) =>
  page.evaluate(() => Object.keys((globalThis as unknown as W).__patch?.nodes ?? {}));

/** The loudest sample the speakers get over `frames` drawn frames, stopping
 *  early once it passes `enough`. Throws if the output could not be read. */
const loudest = (page: Page, frames: number, enough = Infinity) =>
  page.evaluate(
    ([n, stop]) =>
      new Promise<number>((resolve, reject) => {
        let peak = 0;
        let left = n!;
        let reads = 0;
        const look = () => {
          const w = globalThis as unknown as W;
          const out = w.__patch.nodes['pinned-audioOut'];
          const got = out && (w.__engine?.()?.read(out, 'outputSnapshot') as { samples: Float32Array } | undefined);
          if (got) {
            reads++;
            for (const v of got.samples) peak = Math.max(peak, Math.abs(v));
          }
          if (peak > stop! || --left <= 0) {
            if (reads) resolve(peak);
            else reject(new Error('the output was never read'));
          } else requestAnimationFrame(look);
        };
        look();
      }),
    [frames, enough] as const,
  );

const dialog = (page: Page) => page.getByTestId('rack-dialog');

/**
 * Actions 1 and 2, as a newcomer does them: open the rack, then one click on
 * the prompt. Returns with audio allowed and nothing playing.
 *
 * Playwright's own page reads (evaluate, and every locator wait) count as a
 * person's click to the browser and would unlock the audio by themselves. So
 * until the real click the page is only listened to: it says on the console
 * when the prompt and the synth are both there, and whether it was touched.
 */
async function firstVisit(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    const look = () => {
      const synth = (globalThis as unknown as W).__patch?.nodes['first-synth'];
      if (synth && document.querySelector('[data-testid="audio-gate"]')) {
        console.log(`newcomer: ready, touched=${navigator.userActivation.hasBeenActive}`);
      } else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const ready = page.waitForEvent('console', { predicate: (m) => m.text().startsWith('newcomer: ready'), timeout: BOOT_MS });
  await page.goto('/rack');
  expect((await ready).text(), 'the prompt is up because nobody has clicked yet').toContain('touched=false');
  const { width, height } = page.viewportSize()!;
  await page.mouse.click(width / 2, height / 2);
  await expect(page.getByTestId('audio-gate')).toHaveCount(0, { timeout: BOOT_MS });
}

/**
 * The front page, ready to be clicked. Its HTML is there before the app is, and
 * a click that early is a plain link. The "Return to last rack" card is never in
 * the HTML: the app adds it, after the page has come alive and it has found this
 * browser's saved rack. So once it is up, NEW RACK asks the app.
 */
async function frontPage(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('return-to-last-rack')).toBeVisible({ timeout: BOOT_MS });
}

test('first visit: open the rack, click to allow audio, press play, and it is heard', async ({ page }) => {
  // 1 and 2. Open the rack, click once. Nothing starts by itself.
  await firstVisit(page);
  await expect(page.getByTestId('tutorial-card'), 'the tutorial is up, and is not in the way').toBeVisible();
  const play = page.getByTestId('workflow-transport');
  await expect(play).toHaveAttribute('data-running', 'false');
  expect(await loudest(page, 60), 'quiet until play is pressed').toBeLessThan(0.001);

  // 3. Press play.
  await play.click();
  await expect.poll(() => loudest(page, 60, 0.05), { message: 'the speakers get sound', timeout: BOOT_MS }).toBeGreaterThan(0.05);

  // A whole bar of it is at a safe level: clear, and well short of the limit.
  const bar = await loudest(page, 150);
  test.info().annotations.push({ type: 'peak', description: bar.toFixed(3) });
  expect(bar).toBeLessThan(0.8);

  // Space stops it.
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('data-running', 'false');
  await expect.poll(() => loudest(page, 30), { timeout: BOOT_MS }).toBeLessThan(0.001);
});

test('played but not changed, it is replaced without asking; the next rack is empty', async ({ page }) => {
  await firstVisit(page);
  await page.getByTestId('workflow-transport').click();
  await expect(page.getByTestId('workflow-transport')).toHaveAttribute('data-running', 'true');

  await page.evaluate(() => { (window as unknown as { __before: boolean }).__before = true; });
  await fileMenuClick(page, 'workflow-file-new-rack');
  await page.waitForFunction(() => !(window as unknown as { __before?: boolean }).__before);
  await expect(dialog(page)).toHaveCount(0);

  // The last default to arrive is in, so a second synth would be too.
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
  await expect(page.getByTestId('workflow-transport')).toHaveAttribute('data-running', 'true');
  expect(await nodeIds(page)).not.toContain('first-synth');
});

test('untouched, loading over it does not ask; changed, it does, and Load set asks about the slots', async ({ page }) => {
  await firstVisit(page);
  const cutoff = (value?: number) =>
    page.evaluate((v) => {
      const { params } = (globalThis as unknown as W).__patch.nodes['first-synth']!;
      if (v === undefined) delete params.cutoff;
      else params.cutoff = v;
    }, value);
  const file = (hook: '__perfZip.export' | '__presetSet.buildSet') =>
    page.evaluate(async (h) => {
      const [obj, fn] = h.split('.') as [string, string];
      const bytes = await (globalThis as unknown as Record<string, Record<string, () => Promise<Uint8Array>>>)[obj]![fn]!();
      return Array.from(bytes);
    }, hook).then((b) => Buffer.from(b));
  const pick = async (row: string, buffer: Buffer) => {
    const chooser = page.waitForEvent('filechooser');
    await fileMenuClick(page, row);
    await (await chooser).setFiles({ name: 'a.zip', mimeType: 'application/zip', buffer });
  };
  await cutoff(900);
  const zip = await file('__perfZip.export');
  await cutoff();

  await pick('workflow-file-load-performance', zip);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__patch.nodes['first-synth']?.params.cutoff), { timeout: BOOT_MS }).toBe(900);
  await expect(dialog(page)).toHaveCount(0);

  await pick('workflow-file-load-performance', zip);
  await expect(dialog(page)).toContainText('Load this performance?');
  await page.getByTestId('rack-dialog-cancel').click();

  await fileMenuClick(page, 'workflow-quicksave-1', 'workflow-file-quicksave');
  await expect(page.getByTestId('dock-toast')).toContainText('slot 1');
  await pick('workflow-file-load-set', await file('__presetSet.buildSet'));
  await expect(dialog(page)).toContainText('your five slots, and your MIDI mappings');
  await page.getByTestId('rack-dialog-cancel').click();
});

test('it is still there after a refresh, and one change makes the front page ask', async ({ page }) => {
  await firstVisit(page);
  await page.reload();
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('first-synth');

  // One knob, as a person's edit writes it.
  await page.evaluate(() => { (globalThis as unknown as W).__patch.nodes['first-synth']!.params.cutoff = 900; });
  await frontPage(page);
  await page.getByTestId('tile-new-rack').click();
  await expect(dialog(page)).toContainText('Your last rack will be gone');
});

/** The synth, its clip and every cable, as they are in the rack now. */
const seed = (page: Page) =>
  page.evaluate(() => {
    const p = (globalThis as unknown as { __patch: { nodes: Record<string, any>; edges: Record<string, unknown> } }).__patch;
    return JSON.stringify([p.nodes['first-synth'], p.nodes['pinned-clipplayer']?.data?.clips, Object.keys(p.edges).sort()]);
  });

test('undo does not take any of it away, and once deleted it stays deleted', async ({ page }) => {
  await firstVisit(page);
  const before = await seed(page);
  await page.keyboard.press('ControlOrMeta+z');
  const synth = page.locator('.svelte-flow__node[data-id="first-synth"]');
  // The menu opening is a later turn of the page than the undo.
  await synth.click({ button: 'right', position: { x: 60, y: 15 } });
  const remove = page.getByRole('menuitem', { name: /^Delete/ });
  await expect(remove).toBeVisible();
  expect(await seed(page)).toBe(before);

  await remove.click();
  await expect.poll(() => nodeIds(page)).not.toContain('first-synth');
  await page.reload();
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
  expect(await nodeIds(page)).not.toContain('first-synth');
});

test('its clip can be deleted and brought back, and is then as it came', async ({ page }) => {
  await firstVisit(page);
  const before = await seed(page);
  await page.keyboard.press('c');
  const pad = page.getByTestId('clipplayer-face-grid').getByTestId('clipplayer-pad-0');
  await expect(pad).toHaveAttribute('data-state', 'playing');

  await pad.click({ button: 'right' });
  await page.getByTestId('clipplayer-menu-clear-pinned-clipplayer').click();
  await expect(pad).toHaveAttribute('data-state', 'empty');
  const toast = page.getByTestId('dock-toast');
  await expect(toast).toContainText('Deleted');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(pad).not.toHaveAttribute('data-state', 'empty');
  expect(await seed(page)).toBe(before);
});

test('from the front page: an untouched first rack is replaced without asking', async ({ page }) => {
  await firstVisit(page);
  await frontPage(page);
  await page.getByTestId('tile-new-rack').click();
  await page.waitForURL('**/rack');
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
  expect(await nodeIds(page)).not.toContain('first-synth');
});

test('a test browser gets the rack it always got', async ({ page }) => {
  await page.goto('/rack');
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
  expect(await nodeIds(page)).not.toContain('first-synth');
  await expect(page.getByTestId('workflow-transport')).toHaveAttribute('data-running', 'true');
  expect(await page.evaluate(() => localStorage.getItem('pt:first-rack'))).toBeNull();
});
