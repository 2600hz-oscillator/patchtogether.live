// TEMPORARY measurement, removed before review.
import { appendFileSync } from 'node:fs';
import { test, type Browser, type Page } from '@playwright/test';
if (process.env.SOFT) test.use({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] } });
test.setTimeout(600_000);
const HOOK = () => {
  const c = { draws: 0, reads: 0, readMs: 0, sent: 0, sentBytes: 0 };
  (window as any).__c = c;
  for (const P of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype] as any[]) {
    for (const n of ['drawArrays', 'drawElements']) { const o = P[n]; P[n] = function (...a: any[]) { c.draws++; return o.apply(this, a); }; }
    const r = P.readPixels; P.readPixels = function (...a: any[]) { const t = performance.now(); r.apply(this, a); c.reads++; c.readMs += performance.now() - t; };
  }
  const s = RTCDataChannel.prototype.send as any;
  (RTCDataChannel.prototype as any).send = function (d: any) { c.sent++; c.sentBytes += d.byteLength ?? 0; return s.call(this, d); };
};
async function open(b: Browser, url: string) { const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'] }); await ctx.addInitScript(HOOK); const page = await ctx.newPage(); await page.goto(url); return page; }
async function stats(p: Page) {
  const s = await (p as any).__cdp.send('Performance.getMetrics');
  const m = Object.fromEntries(s.metrics.map((x: any) => [x.name, x.value]));
  return { m, c: await p.evaluate(() => ({ ...(window as any).__c })) };
}
async function measure(label: string, pages: Record<string, Page>, out: string[]) {
  const before: any = {};
  for (const [n, p] of Object.entries(pages)) { if (!(p as any).__cdp) { (p as any).__cdp = await p.context().newCDPSession(p); await (p as any).__cdp.send('Performance.enable'); } before[n] = await stats(p); }
  const late = await Promise.all(Object.values(pages).map((p) => p.evaluate(() => new Promise<{ fps: number; worst: number }>((res) => {
    let worst = 0, last = performance.now(), n = 0; const t0 = last;
    const f = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; n++; if (t - t0 < 10_000) requestAnimationFrame(f); else res({ fps: n / ((t - t0) / 1000), worst }); };
    requestAnimationFrame(f);
  }))));
  let i = 0;
  for (const [n, p] of Object.entries(pages)) {
    const a = await stats(p), b = before[n], s = a.m.Timestamp - b.m.Timestamp, f = (k: string) => (((a.m[k] - b.m[k]) / s) * 100).toFixed(0) + '%';
    const l = late[i++];
    out.push(`${label} | ${n} | busy ${f('TaskDuration')} script ${f('ScriptDuration')} layout ${f('LayoutDuration')} | fps ${l.fps.toFixed(1)} worst ${l.worst.toFixed(0)}ms | draws/s ${((a.c.draws - b.c.draws) / s).toFixed(0)} reads/s ${((a.c.reads - b.c.reads) / s).toFixed(1)} readMs/s ${((a.c.readMs - b.c.readMs) / s).toFixed(0)} | sent/s ${((a.c.sent - b.c.sent) / s).toFixed(0)} ${((a.c.sentBytes - b.c.sentBytes) / s / 1024).toFixed(1)}KB/s`);
  }
}
test('@collab measure', async ({ browser }) => {
  const out: string[] = [];
  const say = () => { for (const l of out.splice(0)) { try { appendFileSync(`/proc/${process.ppid}/fd/1`, `MEASURE ${l}\n`); } catch { console.log('MEASURE ' + l); } } };
  const view = (p: Page, v: any) => p.evaluate((x) => (window as any).__flow.setViewport(x), v);
  const getView = (p: Page) => p.evaluate(() => (window as any).__flow.getViewport());
  const maker = await open(browser, '/rack');
  await maker.waitForFunction(() => !!(window as any).__flow, undefined, { timeout: 120_000 });
  await measure('alone, private', { maker }, out); say();
  const home = await getView(maker);
  await maker.getByTestId('workflow-file-trigger').dispatchEvent('click');
  await maker.getByTestId('workflow-file-share').dispatchEvent('click');
  await maker.waitForURL(/\/r\/.+#/, { timeout: 120_000 });
  await maker.waitForFunction(() => (window as any).__provider?.holdsRack && !!(window as any).__flow, undefined, { timeout: 120_000 });
  await maker.waitForFunction(() => !!(window as any).__patch?.nodes['workflow-synesthesia']?.data?.videoZonePlaced, undefined, { timeout: 120_000 });
  await measure('alone, room', { maker }, out); say();
  const guests: Page[] = [];
  const joinStart = await stats(maker);
  for (let i = 0; i < 5; i++) { const g = await open(browser, maker.url()); await g.waitForFunction(() => (window as any).__provider?.holdsRack && !!(window as any).__flow, undefined, { timeout: 120_000 }); guests.push(g); }
  const joined = await stats(maker);
  out.push(`five people join | maker sent ${joined.c.sent - joinStart.c.sent} messages, ${((joined.c.sentBytes - joinStart.c.sentBytes) / 1024).toFixed(0)}KB, busy ${((joined.m.TaskDuration - joinStart.m.TaskDuration) * 1000).toFixed(0)}ms of ${((joined.m.Timestamp - joinStart.m.Timestamp) * 1000).toFixed(0)}ms`);
  for (const [i, g] of guests.entries()) out.push(`guest ${i + 1} sent ${((await g.evaluate(() => (window as any).__c.sentBytes)) / 1024).toFixed(0)}KB`);
  const rack = await maker.evaluate(() => JSON.stringify((window as any).__ydoc.getMap('nodes').toJSON()).length);
  out.push(`rack JSON ${(rack / 1024).toFixed(0)}KB, maker view ${JSON.stringify(home)}, guest view ${JSON.stringify(await getView(guests[0]!))}`); say();
  const all = [maker, ...guests];
  const video = await getView(maker), away = { x: 0, y: 6000, zoom: 0.85 };
  const click = async (p: Page) => { const gate = p.getByTestId('audio-gate'); if (await gate.count()) await gate.dispatchEvent('click'); await gate.waitFor({ state: 'detached', timeout: 60_000 }); const t = Date.now(); await p.getByTestId('workflow-file-trigger').click({ timeout: 100_000 }); const ms = Date.now() - t; await p.getByTestId('workflow-file-trigger').dispatchEvent('click'); return ms; };
  for (const p of [maker, guests[0]!]) await click(p);
  const phase = async (label: string, looking: Page[]) => {
    for (const p of all) await view(p, looking.includes(p) ? video : away);
    await measure(label, { maker, guest: guests[0]! }, out);
    out.push(`${label} | click maker ${await click(maker)}ms guest ${await click(guests[0]!)}ms`); say();
  };
  await phase('everyone at the video modules', all);
  await phase('only the maker at them', [maker]);
  await phase('only a guest at them', [guests[0]!]);
  await phase('nobody at them', []);
  for (const g of guests) await g.context().close();
  all.length = 1;
  await view(maker, video);
  await measure('the others left, maker at the video modules', { maker }, out);
  out.push(`the others left | click maker ${await click(maker)}ms`); say();
});
