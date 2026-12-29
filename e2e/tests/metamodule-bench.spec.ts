// The MetaModule bench page (/metamodule/bench) against a pretend MetaModule.
//
// CANNOT SEE: a real MetaModule, a real browser's MIDI timing, or the audio
// recording of the boundary test. Those are what the page is for.

import { test, expect } from './_fixtures';
import { installMidiDeviceMock, readMidiOutCaptured, unplugMidiPort } from '../_helpers/midi';
import type { Page } from '@playwright/test';

const PORT = { id: 'mm-out', name: 'MetaModule MIDI' };
const IN = { id: 'mm-in', name: 'MetaModule MIDI' };

/** Answer CC 102 on CC 103, as the patch does. */
async function installEcho(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __midiOutSentDetailed: { push(...m: { bytes: number[] }[]): number };
      __midiDeviceMock: { inject(id: string, bytes: number[]): boolean };
    };
    const log = w.__midiOutSentDetailed;
    const push = log.push.bind(log);
    log.push = (...messages) => {
      for (const { bytes } of messages) {
        if (bytes[0] === 0xb0 && bytes[1] === 102) {
          queueMicrotask(() => w.__midiDeviceMock.inject('mm-in', [0xb0, 103, bytes[2]!]));
        }
      }
      return push(...messages);
    };
  });
}

async function open(page: Page): Promise<void> {
  await installMidiDeviceMock(page, { outputs: [PORT], inputs: [IN] });
  await installEcho(page);
  await page.goto('/metamodule/bench');
  await expect(page.getByTestId('mm-bench')).toHaveAttribute('data-ready', 'true');
}

async function pickPorts(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await page.getByTestId('mm-output').selectOption(PORT.id);
  await page.getByTestId('mm-input').selectOption(IN.id);
}

test.describe('MetaModule bench page', () => {
  test('sends nothing until a port is picked and a button pressed', async ({ page, errorWatch }) => {
    void errorWatch;
    await open(page);
    const volts = page.getByRole('button', { name: 'Out 3 to 1 V' });
    await expect(volts).toBeDisabled();
    await page.getByRole('button', { name: 'Connect MIDI' }).click();
    await expect(page.getByTestId('mm-output')).toBeEnabled();
    // Connected, but nobody has said which port.
    await expect(page.getByTestId('mm-output')).toHaveValue('');
    await expect(volts).toBeDisabled();
    await page.getByTestId('mm-output').selectOption(PORT.id);
    await page.getByTestId('mm-input').selectOption(IN.id);
    await expect(volts).toBeEnabled();
    expect(await readMidiOutCaptured(page)).toEqual([]);

    await volts.click();
    await expect(page.getByTestId('mm-status')).toHaveText('Out 3 to 1 V: done.');
    // The zero line, then jack 3 at 9754, the nearest step to 1 V.
    expect((await readMidiOutCaptured(page)).map((m) => m.bytes)).toEqual([
      [0xb0, 28, 63, 0xb0, 60, 64, 0xb0, 22, 76, 0xb0, 54, 26],
    ]);
  });

  test('pings, and shows what came back', async ({ page, errorWatch }) => {
    void errorWatch;
    await open(page);
    await pickPorts(page);
    await page.getByRole('button', { name: 'Ping', exact: true }).click();
    await expect(page.getByTestId('mm-pings')).toContainText('500 of 500', { timeout: 30_000 });
    await expect(page.getByTestId('mm-monitor')).toContainText('103');
  });

  test('Stop ends a sweep and puts Out 1 back at 0 V', async ({ page, errorWatch }) => {
    void errorWatch;
    await open(page);
    await pickPorts(page);
    await page.getByRole('button', { name: 'Rate sweep' }).click();
    await expect.poll(async () => (await readMidiOutCaptured(page)).length).toBeGreaterThan(10);
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByTestId('mm-status')).toHaveText('Stopped.');
    const last = (await readMidiOutCaptured(page)).at(-1)!;
    expect(last.bytes).toEqual([0xb0, 28, 63, 0xb0, 60, 64, 0xb0, 20, 63, 0xb0, 52, 64]);
  });

  test('says so when the cable is pulled', async ({ page, errorWatch }) => {
    void errorWatch;
    await open(page);
    await pickPorts(page);
    await unplugMidiPort(page, PORT.id);
    await expect(page.getByTestId('mm-status')).toContainText('That output went away');
    await expect(page.getByRole('button', { name: 'Out 1 to 0 V' })).toBeDisabled();
  });

  test('the boundary test runs without an audio input', async ({ page, errorWatch }) => {
    void errorWatch;
    await open(page);
    await pickPorts(page);
    await page.getByRole('button', { name: 'Boundary test' }).click();
    await expect(page.getByTestId('mm-status')).toHaveText('Boundary test: done.', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('mm-dips')).toContainText('fine byte first');
  });

  test('offers every patch file, and serves it', async ({ page }) => {
    await page.goto('/metamodule/bench');
    for (const name of [
      'pt-bridge-1.yml',
      'pt-bench-1.yml',
      'pt-sync-1.yml',
      'pt-sync-jacks-1.yml',
      'pt-scope-1.yml',
    ]) {
      await expect(page.getByRole('link', { name })).toHaveAttribute('href', `/metamodule/${name}`);
      const res = await page.request.get(`/metamodule/${name}`);
      expect(res.ok()).toBe(true);
      expect(await res.text()).toContain('PatchData:');
    }
  });
});
