// 可选端到端检查。使用独立无痕上下文和本机随机端口，不访问外部接口。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');

async function run() {
  const server = spawn(process.env.PYTHON || 'python', ['-c', [
    'from server import Handler, ThreadingHTTPServer',
    'Handler.log_message = lambda *args: None',
    'httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)',
    'print(httpd.server_port, flush=True)',
    'httpd.serve_forever()',
  ].join('\n')], { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  let browser;
  try {
    const [port] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit')]);
    assert.ok(Number(String(port)), '本地测试服务未启动');
    const base = 'http://127.0.0.1:' + String(port).trim();
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
    context.setDefaultTimeout(10000);
    const errors = [];
    context.on('page', tab => tab.on('pageerror', e => { errors.push(e.message); console.error(e); }));
    await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    // 使用快照中真实存在的一天，避免测试随着运行日期漂移。
    const snapshot = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'data.js'), 'utf8');
    const data = JSON.parse(snapshot.slice(snapshot.indexOf('{'), snapshot.lastIndexOf('}') + 1));
    const day = data.tabs[0].records.map(r => r.v.更新日期).filter(Boolean).sort().at(-1);
    await page.clock.install({ time: new Date(day + 'T12:00:00') });
    await page.goto('/');
    await page.waitForURL('**/login.html');
    await page.click('#tabReg');
    await page.fill('#regName', '离线测试');
    await page.fill('#regPwd', 'pass1234');
    await page.fill('#regPwd2', 'pass1234');
    await page.click('#formReg button');
    await page.waitForSelector('#tableBody tr[data-rid]');
    const read = name => page.evaluate(name => JSON.parse(localStorage.getItem(Auth.userKey(Auth.dataKeys[name]))), name);
    assert.equal(await read('track'), null);
    assert.equal(await page.locator('#tableBody tr').count(), 50);
    const today = Number(await page.textContent('#stNew'));
    assert.ok(today > 0);
    await page.locator('.new-card [data-opening=hide]').first().click();
    assert.equal(Number(await page.textContent('#stNew')), today - 1);
    await page.click('[data-opening=restore]');
    assert.equal(Number(await page.textContent('#stNew')), today);
    await page.selectOption('#filterDate', 'today');
    assert.equal(await page.textContent('#countNote'), '共 ' + today + ' 家公司');
    await page.click('#btnReset');
    await page.locator('#pager button').filter({ hasText: /^2$/ }).click();
    const first = page.locator('#tableBody tr').first();
    const id = await first.getAttribute('data-rid');
    await first.locator('[data-action=apply]').click();
    assert.deepEqual(Object.keys(await read('track')), [id]);
    assert.equal(await page.textContent('#stApplied'), '1');
    assert.equal(await page.textContent('#pager .active'), '2');
    await first.locator('[data-action=editInterview]').first().click();
    await first.locator('[type=datetime-local]').fill('2027-05-25T15:00');
    await first.locator('[type=url]').fill('https://example.org/meeting');
    await first.locator('.itv-edit .save').click();
    assert.equal(await page.textContent('#itvRemindCount'), '1');
    await page.click('.irc-done');
    assert.equal(await page.textContent('#stItv'), '0');
    assert.equal(await first.locator('.itv-chip.done').count(), 1);
    assert.equal((await read('track'))[id].itv[1].link, 'https://example.org/meeting');
    console.log('✓ 注册、分页、单条存储、面试提醒');

    const name = "测试'公司 <abc>";
    for (const index of [1, 2]) {
      await page.click('[data-add=assess]');
      await page.fill('#addName', name);
      if (index === 1) {
        await page.click('#addItemSubmit');
        assert.equal(await read('entries'), null);
        await page.click('#addStrips .strip-add');
        await page.locator('#addStrips .strip-add').last().click();
        await page.locator('#addStrips .strip-del').nth(1).click();
        await page.locator('#addStrips .strip-del').last().click();
      }
      await page.fill('#addStrips input', 'https://example.org/' + index);
      await page.fill('#addDeadline', '2027-04-0' + index);
      await page.click('#addItemSubmit');
      await page.waitForSelector('#addItemModal', { state: 'hidden' });
    }
    const [entry] = await read('entries');
    assert.equal(await page.textContent('#reminderCount'), '2');
    await page.fill('#searchInput', name);
    await page.waitForSelector('tr[data-rid="' + entry.id + '"]');
    await first.locator('[data-action=editAssessment]').click();
    await first.locator('.assess-edit [type=url]').nth(1).fill('https://example.org/new');
    await first.locator('.assess-edit .save').click();
    assert.deepEqual((await read('track'))[entry.id].assessList.map(it => it.links), [
      ['https://example.org/1'], ['https://example.org/new'],
    ]);
    await page.locator('.rc-done').first().click();
    assert.equal(await page.textContent('#stAssess'), '0');
    await page.click('.rc-done');
    assert.equal(await page.textContent('#stAssess'), '1');
    await first.locator('[data-action=apply]').click();
    await first.locator('.offer-btn').click();
    assert.equal(await page.textContent('#stOffer'), '1');
    console.log('✓ 表单校验、自定义公司、独立多次测评、Offer');

    const tracked = await context.newPage();
    await tracked.goto('/tracked.html');
    assert.equal(await tracked.textContent('#stTotal'), '2');
    await tracked.click('tr[data-rid="' + entry.id + '"] [data-action=apply]');
    await page.waitForFunction(() => document.getElementById('stApplied').textContent === '1');
    const secondary = await page.evaluate(() => {
      const primary = new Set(QIUZHAO_DATA.tabs.flatMap(t => t.records.map(r => r.v.公司名称?.trim())));
      return SOURCE2_DATA.records.map(r => r.公司名称?.trim()).find(n => n && !primary.has(n));
    });
    await tracked.fill('#searchInput', secondary);
    const result = tracked.locator('tr[data-rid^="s2_"]').first();
    await result.waitFor();
    assert.match(await result.locator('[data-action=apply]').textContent(), /未投递/);
    await result.locator('[data-action=apply]').click();
    await page.waitForFunction(() => document.getElementById('stApplied').textContent === '2');
    await tracked.fill('#searchInput', '');
    await tracked.waitForFunction(() => document.querySelectorAll('tr[data-rid]').length === 2);
    console.log('✓ 跨页同步、总表搜索、未投递状态');

    const jobs = await page.locator('.os-job').count();
    await page.fill('#osSearch', 'noResult99999');
    assert.equal(await page.locator('.os-job').count(), jobs);
    await page.click('#manualRefresh');
    await page.waitForSelector('#manualRefresh:enabled');
    assert.match(await page.textContent('#toast'), /数据已刷新/);
    await page.route('**/data.js?*', route => route.abort());
    await page.click('#manualRefresh');
    await page.waitForSelector('#manualRefresh:enabled');
    assert.match(await page.textContent('#toast'), /保留上次/);
    assert.equal(await page.textContent('#stApplied'), '2');

    for (const tab of [tracked, page]) {
      await tab.setViewportSize({ width: 390, height: 844 });
      assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tab.url());
    }
    await tracked.click('#doLogout');
    await page.waitForURL('**/login.html');
    assert.deepEqual(errors, []);
    console.log('✓ 刷新成功/失败、移动端宽度、跨页退出');
  } finally {
    server.kill();
    await browser?.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
