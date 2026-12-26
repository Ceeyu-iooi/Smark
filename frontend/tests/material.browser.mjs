// Build first. Isolated browser, local production assets and a synthetic read-only API.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const dist = new URL('../dist/', import.meta.url);
const origin = 'http://smark.test';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BINARY || undefined });
const shots = process.env.SMARK_THEME_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const screenshot = (page, name) => shots && page.screenshot({path: shots + '/' + name + '.png'});
let session = true;
const errors = [];
try {
  const ctx = await browser.newContext({ viewport:{width:1360,height:900}, reducedMotion:'reduce' });
  const api = { '/activity':[], '/meta':{}, '/statistics':{documentCount:0,savedCount:0,itemCounts:{},entityLabels:{}}, '/jobs':[], '/settings/model':{provider:'deepseek',providers:[]}, '/models':{providers:[]}, '/documents':{rows:[],total:0,page:1,size:16} };
  api['/workspace'] = { documents:[], jobs:[], statistics:api['/statistics'], meta:{} };
  let seenEditions = [];
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/v1/auth/me') return route.fulfill(session
      ? {json:{seenEditions,id:'demo',username:'demo',role:'member',authEnabled:true}}
      : {status:401,json:{error:{message:'请登录'}}});
    if (url.pathname === '/api/v1/auth/notices/0.1.3.1-6' && route.request().method() === 'POST') {
      seenEditions = ['0.1.3.1-6'];
      return route.fulfill({json:{}});
    }
    if (url.pathname.startsWith('/api/v1/')) return route.fulfill({json:api[url.pathname.slice(7)] ?? {}});
    try {
      const path = ['/', '/developer'].includes(url.pathname) ? 'index.html' : url.pathname.slice(1);
      return await route.fulfill({path:fileURLToPath(new URL(path, dist))});
    } catch { return route.fulfill({status:404,body:''}); }
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  const root = page.locator('html');
  const material = () => root.getAttribute('data-material');
  const settings = async () => {
    if (await page.evaluate(() => innerWidth <= 760)) await page.locator('.sidebar-toggle').click();
    await page.getByRole('button',{name:'设置',exact:true}).click();
    await page.getByRole('button',{name:'外观',exact:true}).click();
  };
  const pick = (label) => page.getByText(label,{exact:true}).last().click();
  const css = async (selector, key) => page.locator(selector).first().evaluate((el,k)=>getComputedStyle(el)[k],key);
  await page.goto(origin);
  await page.locator('.glass-tabs').waitFor();
  assert.equal(await material(),null);
  const classic = await css('.glass-tabs','borderRadius');
  await page.getByRole('dialog',{name:'更新日志'}).waitFor();
  await page.getByRole('button',{name:'0.1.3.1',exact:true}).click();
  await page.locator('.bulletin a[href$="/releases/tag/0.1.3.1"]').waitFor();
  await page.getByRole('button',{name:'Preview'}).click();
  await page.getByRole('button',{name:'关闭更新日志'}).click();
  await settings();
  await pick('新粗野主义');
  assert.equal(await material(),'neo');
  await page.locator('.orb-anchor .bean canvas').first().waitFor({state:'attached'});
  const neo = page.getByRole('radio',{name:'新粗野主义'});
  assert.equal(await neo.isChecked(),true);
  await neo.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await material(),'glass');
  assert.equal(await page.getByRole('radio',{name:'液态玻璃'}).isChecked(),true);
  await page.keyboard.press('Escape');
  await page.reload(); await page.locator('.glass-tabs').waitFor();
  assert.equal(await material(),'glass');
  await page.locator('.dashboard-grid').waitFor();
  assert.equal(await page.locator('.bulletin').isVisible(),false);
  assert.deepEqual(seenEditions,['0.1.3.1-6']);
  const peer = await ctx.newPage(); await peer.goto(origin + '/developer');
  await peer.locator('.developer-topbar').waitFor();
  assert.equal(await peer.locator('html').getAttribute('data-material'),'glass');
  for (const width of [1360,390]) {
    await page.setViewportSize({width,height:900});
    for (const [label,value] of [['新粗野主义','neo'],['液态玻璃','glass'],['经典',null]]) {
      await settings();
      await pick(label);
      await peer.waitForFunction(v => (document.documentElement.dataset.material || null) === v,value);
      for (const [button, mode] of [['深色主题','dark'],['浅色主题','light']]) {
        await page.getByRole('button',{name:button,exact:true}).click();
        assert.equal(await root.getAttribute('data-theme'),mode);
        assert.equal(await material(),value);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
        await screenshot(page, width+'-'+mode+'-'+(value??'classic')+'-settings');
      }
      await page.keyboard.press('Escape');
      assert.equal(await css('.glass-tabs','borderRadius') === classic,value !== 'neo');
      await screenshot(page,width+'-'+(value??'classic')+'-dashboard');
    }
  }
  await settings(); await pick('液态玻璃'); await page.keyboard.press('Escape');
  await page.emulateMedia({forcedColors:'active'});
  assert.equal(await css('.glass-tabs','backdropFilter'),'none');
  await page.emulateMedia({forcedColors:'none',contrast:'more'});
  assert.equal(await css('.glass-tabs','backdropFilter'),'none');
  const devtools = await ctx.newCDPSession(page);
  await devtools.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-transparency: reduce)').matches),true);
  assert.equal(await css('.glass-tabs','backdropFilter'),'none');
  session = false; await page.reload();
  await page.getByRole('button',{name:'登录'}).click();
  await page.getByText('请输入用户名',{exact:true}).waitFor();
  assert.equal(await material(),'glass');
  assert.deepEqual(errors,[]);
  console.log('PASS: native radio / keyboard / persistence / other-tab developer / 2 widths × 3 materials × 2 color modes / forced colors / contrast / reduced transparency / login validation');
} finally { await browser.close(); }
