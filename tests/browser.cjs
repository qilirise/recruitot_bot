// 可选端到端检查。使用独立无痕上下文和本机随机端口，不访问外部接口。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');

async function openDetail(tab, row) {
  await row.locator('[data-info]').first().click();
  const detail = tab.locator('dialog#detail[open]');
  await detail.waitFor();
  return detail;
}

async function closeDetail(tab) {
  await tab.keyboard.press('Escape');
  await tab.locator('#detail').waitFor({ state: 'hidden' });
}

async function checkWidth(tab) {
  assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tab.url());
}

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
    const cohort = String(Number(day.slice(0, 4)) + 1).slice(-2) + ' 届';
    assert.equal(await page.textContent('.brand [data-cohort]'), cohort);
    await page.click('#tabReg');
    await page.fill('#regName', '离线测试');
    await page.fill('#regPwd', 'pass1234');
    await page.fill('#regPwd2', 'pass1234');
    await page.click('#formReg .reveal');
    assert.equal(await page.getAttribute('#regPwd', 'type'), 'text');
    await page.click('#formReg .reveal');
    assert.equal(await page.getAttribute('#regPwd', 'type'), 'password');
    await page.click('#formReg button[type=submit]');
    await page.waitForSelector('#tableBody tr[data-rid]');
    assert.deepEqual(await page.locator('[data-cohort]').allTextContents(), [cohort, cohort]);
    assert.equal(await page.textContent('#dataTime'), '更新于 ' + data.generatedAt.slice(0, 16));
    const read = name => page.evaluate(name => JSON.parse(localStorage.getItem(Auth.userKey(Auth.dataKeys[name]))), name);
    assert.equal(await read('track'), null);
    assert.equal(await page.locator('#tableBody tr[data-rid]').count(), 12);
    const first = page.locator('#tableBody tr[data-rid]').first();
    const today = Number(await page.textContent('#stNew'));
    assert.ok(today > 0);
    await page.selectOption('#filterDate', 'today');
    assert.equal(await page.textContent('#countNote'), today.toLocaleString('zh-CN'));
    const detail = await openDetail(page, first);
    await detail.locator('[data-action=hide]').click();
    await detail.waitFor({ state: 'hidden' });
    assert.equal(Number(await page.textContent('#stNew')), today - 1);
    assert.equal(await page.textContent('#countNote'), (today - 1).toLocaleString('zh-CN'));
    await page.click('[data-opening=restore]');
    assert.equal(Number(await page.textContent('#stNew')), today);
    assert.equal(await page.textContent('#countNote'), today.toLocaleString('zh-CN'));
    await page.click('#btnReset');
    await page.locator('#pager button').filter({ hasText: /^2$/ }).click();
    const id = await first.getAttribute('data-rid');
    await first.locator('[data-action=apply]').click();
    assert.deepEqual(Object.keys(await read('track')), [id]);
    assert.equal(await page.textContent('#stApplied'), '1');
    assert.equal(await page.textContent('#pager .active'), '2');
    await openDetail(page, first);
    await detail.locator('[data-action=editInterview]').first().click();
    await detail.locator('.itv-edit [type=datetime-local]').fill('2027-05-25T15:00');
    await detail.locator('.itv-edit [type=url]').fill('https://example.org/meeting');
    await detail.locator('.itv-edit .save').click();
    await closeDetail(page);
    assert.equal(await page.locator('.itv-remind-card').count(), 1);
    assert.equal(await page.textContent('#stItv'), '1');
    await page.click('.irc-done');
    assert.equal(await page.textContent('#stItv'), '0');
    await openDetail(page, first);
    assert.equal(await detail.locator('.itv-chip.done').count(), 1);
    await closeDetail(page);
    assert.equal((await read('track'))[id].itv[1].link, 'https://example.org/meeting');
    console.log('✓ 注册、筛选、隐藏与恢复、分页、单条存储、面试提醒');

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
    assert.equal(await page.locator('.reminder-card').count(), 2);
    await page.fill('#searchInput', name);
    await page.waitForSelector('tr[data-rid="' + entry.id + '"]');
    await openDetail(page, first);
    await detail.locator('[data-action=editAssessment]').click();
    await detail.locator('.assess-edit [type=url]').nth(1).fill('https://example.org/new');
    await detail.locator('.assess-edit .save').click();
    await closeDetail(page);
    assert.deepEqual((await read('track'))[entry.id].assessList.map(it => it.links), [
      ['https://example.org/1'], ['https://example.org/new'],
    ]);
    await page.locator('.rc-edit-btn').last().click();
    assert.equal(await page.inputValue('#addDeadline'), '2027-04-02');
    await page.fill('#addDeadline', '2027-04-03');
    await page.click('#addItemSubmit');
    assert.deepEqual((await read('track'))[entry.id].assessList.map(it => it.deadline), [
      '2027-04-01', '2027-04-03',
    ]);
    await page.locator('.rc-done').first().click();
    assert.equal(await page.textContent('#stAssess'), '0');
    await page.click('.rc-done');
    assert.equal(await page.textContent('#stAssess'), '1');
    await first.locator('[data-action=apply]').click();
    await openDetail(page, first);
    await detail.locator('.offer-btn').selectOption('offered');
    await closeDetail(page);
    assert.equal(await page.textContent('#stOffer'), '1');
    console.log('✓ 表单校验、自定义公司、独立多次测评、Offer');

    const tracked = await context.newPage();
    await tracked.goto('/tracked.html');
    assert.equal(await tracked.textContent('#countNote'), '2');
    await tracked.selectOption('#filterStage', 'offered');
    assert.equal(new URL(tracked.url()).hash, '#offered');
    assert.equal(await tracked.textContent('#countNote'), '1');
    await tracked.click('#btnReset');
    const trackedDetail = await openDetail(tracked, tracked.locator('tr[data-rid="' + entry.id + '"]'));
    await trackedDetail.locator('[data-action=apply]').click();
    await closeDetail(tracked);
    await page.waitForFunction(() => document.getElementById('stApplied').textContent === '1');
    const secondary = await page.evaluate(() => {
      const primary = new Set(QIUZHAO_DATA.tabs.flatMap(t => t.records.map(r => r.v.公司名称?.trim())));
      return SOURCE2_DATA.records.map(r => r.公司名称?.trim()).find(n => n && !primary.has(n));
    });
    // 我的投递只查个人记录。主看板可以找到总表独有的公司。
    await tracked.fill('#searchInput', secondary);
    await tracked.waitForFunction(() => document.getElementById('countNote').textContent === '0');
    await page.fill('#searchInput', secondary);
    const result = page.locator('tr[data-rid^="s2_"]').first();
    await result.waitFor();
    const secondaryId = await result.getAttribute('data-rid');
    const apply = result.locator('[data-action=apply]');
    assert.equal(await apply.getAttribute('aria-pressed'), 'false');
    await apply.click();
    assert.equal(await apply.getAttribute('aria-pressed'), 'true');
    assert.equal((await read('track'))[secondaryId].applied, true);
    assert.equal(await page.textContent('#stApplied'), '2');
    await tracked.waitForSelector('tr[data-rid^="s2_"]');
    assert.equal(await tracked.locator('tr[data-rid]').first().getAttribute('data-rid'), secondaryId);
    await tracked.fill('#searchInput', '');
    await tracked.waitForFunction(() => document.querySelectorAll('tr[data-rid]').length === 2);
    console.log('✓ 跨页同步、总表搜索、个人投递筛选');

    assert.equal(await page.locator('.os-card').count(), 0);
    await page.click('#navSalary');
    await page.waitForURL(url => url.hash === '#salary');
    await page.waitForSelector('.os-card');
    const salaries = await page.evaluate(() => OFFERSHOW_DATA.list.length);
    assert.equal(await page.locator('.os-card').count(), Math.min(12, salaries));
    if (salaries > 12) {
      await page.click('#osMore');
      assert.equal(await page.locator('.os-card').count(), Math.min(24, salaries));
    }
    await page.fill('#osSearch', 'noResult99999');
    assert.equal(await page.locator('.os-card').count(), 0);
    await page.click('#osJobsTab');
    assert.equal(await page.inputValue('#osSearch'), '');
    assert.ok(await page.locator('.os-job').count() > 0);
    await page.fill('#osSearch', 'otherSearch99999');
    assert.equal(await page.locator('.os-job').count(), 0);
    await page.click('#osSalaryTab');
    assert.equal(await page.inputValue('#osSearch'), 'noResult99999');
    await page.click('#osJobsTab');
    assert.equal(await page.inputValue('#osSearch'), 'otherSearch99999');
    await page.click('#navHome');
    await page.waitForSelector('#boardView');
    assert.equal(await page.inputValue('#searchInput'), secondary);
    console.log('✓ 薪资分批加载、分类搜索、返回时保留看板筛选');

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
      await checkWidth(tab);
      const drawer = await openDetail(tab, tab.locator('#tableBody tr[data-rid]').first());
      assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth));
      await closeDetail(tab);
    }
    // 同一公司多轮面试按时间排序，概览仍只计一家公司。
    for (const [stage, time] of [['6', '2027-06-03T10:30'], ['5', '2027-06-02T09:30']]) {
      await page.click('[data-add=assess]');
      await page.selectOption('#addType', 'interview');
      assert.ok(await page.isVisible('#addItvFields'));
      assert.ok(await page.isHidden('#addAssessFields'));
      await page.fill('#addName', name);
      await page.selectOption('#addItvStage', stage);
      await page.fill('#addItvTime', time);
      await page.click('#addItemSubmit');
      await page.waitForSelector('#addItemModal', { state: 'hidden' });
    }
    const rounds = page.locator('.itv-remind-card');
    assert.deepEqual(await rounds.evaluateAll(cards => cards.map(card => card.dataset.stage)), ['5', '6']);
    assert.equal(await page.textContent('#stItv'), '1');
    assert.ok(await rounds.last().isHidden());
    await page.click('#agendaToggle');
    assert.ok(await rounds.last().isVisible());
    await rounds.first().locator('.irc-edit-btn').click();
    assert.equal(await page.inputValue('#addItvStage'), '5');
    assert.equal(await page.isDisabled('#addItvStage'), true);
    await page.fill('#addItvTime', '2027-06-04T10:30');
    await page.click('#addItemSubmit');
    assert.deepEqual(await rounds.evaluateAll(cards => cards.map(card => card.dataset.stage)), ['6', '5']);
    await rounds.first().locator('.irc-done').click();
    assert.equal(await page.textContent('#stItv'), '1');
    page.once('dialog', d => d.dismiss());
    await page.click('.irc-del');
    assert.equal(await rounds.count(), 1);
    page.once('dialog', d => d.accept());
    await page.click('.irc-del');
    assert.equal(await rounds.count(), 0);
    assert.equal(await page.textContent('#stItv'), '0');
    assert.equal((await read('track'))[entry.id].itv[6].done, true);
    assert.equal((await read('track'))[entry.id].itv[5], undefined);
    await page.click('#openCloudModal');
    await page.fill('#cloudTokenInput', 'test-placeholder');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('cloudTokenInput').value);
    await tracked.click('#createEntry');
    await tracked.fill('#entryName', '移动端测试企业');
    await tracked.fill('#entryUrl', 'example.org/jobs');
    await tracked.click('#saveEntry');
    assert.equal(await tracked.inputValue('#searchInput'), '移动端测试企业');
    const added = await openDetail(tracked, tracked.locator('tr[data-rid]').first());
    assert.equal(await added.locator('.detail-links a').getAttribute('href'), 'https://example.org/jobs');
    await closeDetail(tracked);
    await page.waitForFunction(() => document.getElementById('stApplied').textContent === '3');
    await page.setViewportSize({ width: 320, height: 720 });
    await page.click('#btnReset');
    await checkWidth(page);
    await tracked.click('#accountMenu summary');
    await tracked.click('#doLogout');
    await page.waitForURL('**/login.html');
    assert.deepEqual(errors, []);
    console.log('✓ 刷新成功/失败、移动端详情与日程、跨页退出');
  } finally {
    server.kill();
    await browser?.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
