const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const model = require('../miniapp/miniprogram/lib/model')
const listPage = require('../miniapp/miniprogram/lib/list')

function checkBindings(definition, ...paths) {
  for (const name of paths) {
    const source = fs.readFileSync(path.join(__dirname, '../miniapp/miniprogram', name + '.wxml'), 'utf8')
    for (const match of source.matchAll(/(?:bind|catch)\w+="(\w+)"/g)) {
      assert.equal(typeof definition[match[1]], 'function', name + ' 缺少处理函数 ' + match[1])
    }
  }
}

function page(definition) {
  definition.setData = patch => {
    assert.ok(Buffer.byteLength(JSON.stringify(patch)) < 128 * 1024)
    Object.assign(definition.data, JSON.parse(JSON.stringify(patch)))
  }
  definition.onLoad()
  definition.onShow()
  return definition
}
const event = (dataset = {}, value) => ({ currentTarget: { dataset }, detail: { value } })

function mockStore() {
  const row = (id, date = '') => ({ id, v: {
    公司名称: id, 行业: '教育', 工作地点: '杭州', 批次: '秋招', 更新日期: date, 招聘截止日期: '2020 2 3',
  } })
  const today = model.dateKey()
  const catalog = model.createCatalog({
    tabs: [{ records: [row('日报', today), ...Array.from({ length: 23 }, (_, i) => row('B' + i))] },
      { records: [row('Referral', today)] }],
  }, { records: [{ 公司名称: '总表', 更新日期: today }] })
  const state = { catalog, entries: [], hided: ['B0'], track: {
    B0: { applied: true }, Referral: { applied: true, offer: 'offered' }, s2_总表: { assess: true },
  } }
  let filter = ''
  return {
    account: () => ({ kind: 'wechat' }),
    state: () => state,
    get: id => model.progress(state.track, catalog.byId.get(id)),
    save: async (id, st) => { state.track[id] = st },
    hide: async ids => { state.hided = ids },
    setFilter: key => { filter = key },
    takeFilter() { const current = filter; filter = ''; return current },
  }
}

test('日期保留年份，跨年重新展示首页时届别自动变为下一届，职位时间仍取自原数据', t => {
  const before = new Date(2026, 11, 31, 23, 59, 59)
  t.mock.timers.enable({ apis: ['Date'], now: before.getTime() })
  const store = mockStore()
  store.state().generatedAt = '2026-12-30T12:34:56'
  const home = page(listPage(store, false))
  assert.equal(home.data.stamp, '2026 年 12 月 31 日 · 星期四')
  assert.equal(home.data.cohort, '27')
  t.mock.timers.tick(1000)
  home.onShow()
  assert.equal(home.data.stamp, '2027 年 1 月 1 日 · 星期五')
  assert.equal(home.data.cohort, '28')
  assert.equal(home.data.updated, '2026-12-30 12:34')
  assert.match(fs.readFileSync(path.join(__dirname, '../miniapp/miniprogram/pages/home/index.wxml'), 'utf8'), /{{cohort}} 届秋招/)
})

test('游客一直停在首页时，跨年自动刷新，切入后台清除计时器', t => {
  const before = new Date(2026, 11, 31, 23, 59, 59)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: before.getTime() })
  const home = page(listPage(mockStore(), false))
  home.route = 'pages/home/index'
  const store = { account: () => ({ kind: 'guest' }), cloudEnabled: () => false }
  let app
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniapp/miniprogram/app.js'), 'utf8'), {
    App(spec) { app = spec }, require: () => store, Date, setTimeout, clearTimeout, clearInterval,
    getCurrentPages: () => [home],
  })
  app.onShow()
  t.mock.timers.tick(1000)
  assert.equal(home.data.cohort, '28')
  assert.equal(home.data.stamp, '2027 年 1 月 1 日 · 星期五')
  app.onHide()
  t.mock.timers.tick(86400000)
  assert.equal(home.data.stamp, '2027 年 1 月 1 日 · 星期五')
})

test('机会页只传当前页，搜索默认全库，近期仅日报，支持翻页和恢复', async () => {
  global.wx = { pageScrollTo() {}, showToast() {} }
  const home = page(listPage(mockStore(), false))
  checkBindings(home, 'pages/home/index', 'templates/registry')
  assert.equal(home.data.count, 23)
  assert.equal(home.data.rows.length, 12)
  assert.equal(home.data.today, 1)
  assert.equal(home.data.week, 1)
  assert.equal(home.data.rows[0].time, '2020-02-03 已截止')
  home.flip(event({ delta: 1 }))
  assert.equal(home.data.rows.length, 11)
  await home.restore()
  assert.equal(home.data.count, 24)
  home.selectScope(event({}, '1'))
  assert.equal(home.data.count, 26)
  home.openIndustry()
  home.searchIndustry(event({}, '教'))
  assert.deepEqual(home.data.industryOptions, ['教育'])
  home.pickIndustry(event({ name: '教育' }))
  assert.equal(home.data.count, 25)
  home.reset()
  home.confirmSearch(event({}, ' ReFeR '))
  assert.equal(home.data.rows[0].id, 'Referral')
  home.selectScope(event({}, '2'))
  assert.equal(home.data.count, 0)
  home.clearSearch()
  assert.deepEqual(home.data.rows.map(x => x.id), ['日报'])
  await home.apply(event({ id: '日报' }))
  assert.equal(home.data.metrics[0].count, 3)
})

test('投递不受隐藏影响，概览带进度切换并清除上次搜索，未投递的测评独立统计', () => {
  global.wx = { switchTab({ url }) { assert.equal(url, '/pages/tracked/index') } }
  const store = mockStore()
  const tracked = page(listPage(store, true))
  checkBindings(tracked, 'pages/tracked/index', 'templates/registry')
  const home = page(listPage(store, false))
  assert.equal(tracked.data.count, 2)
  tracked.confirmSearch(event({}, 'B0'))
  assert.equal(tracked.data.count, 1)
  home.metric(event({ status: 'assessed' }))
  tracked.onShow()
  assert.deepEqual(tracked.data.rows.map(x => x.id), ['s2_总表'])
  tracked.metric(event({ status: 'offered' }))
  assert.equal(tracked.data.count, 1)
  assert.equal(tracked.data.rows[0].tag, '已获 Offer')
})

test('自定义投递返回后定位新增公司，切换账户后清除上一账户的搜索词', () => {
  global.wx = { navigateTo() {} }
  const store = mockStore()
  const tracked = page(listPage(store, true))
  const state = store.state()
  tracked.entry()
  state.entries = [{ id: 'en_1', name: '自定义公司', tracked: true }]
  state.catalog = model.createCatalog({}, {}, state.entries)
  tracked.onShow()
  assert.equal(tracked.data.query, '自定义公司')
  assert.equal(tracked.data.rows[0].id, 'en_1')
  state.profileId = 'other'
  tracked.onShow()
  assert.equal(tracked.data.query, '')
})

test('切换账户不会沿用搜索、缓存卡片、隐藏操作或尚未完成的刷新', async () => {
  let choose, finish
  global.wx = { showActionSheet(o) { choose = o.success }, showToast() {}, stopPullDownRefresh() {} }
  const store = mockStore()
  const state = store.state()
  state.profileId = 'A'
  store.refreshFeed = () => new Promise(resolve => { finish = resolve })
  const home = page(listPage(store, false))
  home.confirmSearch(event({}, 'Referral'))
  assert.equal(home.data.rows[0].applied, true)
  home.more(event({ id: 'Referral' }))
  const refreshing = home.onPullDownRefresh()
  home.search(event({}, '尚未执行的搜索'))
  home.onHide()
  assert.equal(home.data.paused, true)
  assert.equal(home.data.query, '')
  state.profileId = 'B'
  state.track = {}
  state.hided = []
  finish(true)
  await refreshing
  assert.equal(home.data.paused, true)
  home.onShow()
  assert.equal(home.data.query, '')
  assert.equal(home.data.paused, false)
  assert.equal(home.data.rows.every(row => !row.applied), true)
  assert.equal(home.data.metrics[0].count, 0)
  choose({ tapIndex: 0 })
  assert.deepEqual(state.hided, [])
  home.confirmSearch(event({}, 'B0'))
  state.profileId = 'C'
  await home.apply(event({ id: 'B0' }))
  assert.equal(home.data.query, '')
  assert.deepEqual(state.track, {})
})

test('薪资和 WLB 搜索词、已展示条数相互独立', t => {
  const store = require('../miniapp/miniprogram/lib/store')
  const salary = {
    list: Array.from({ length: 13 }, (_, i) => ({ company: '甲', id: 'a' + i, position: '工程师' })),
    jobs: [{ topic_title: '杭州WLB-乙-全部', topic_content: '所在城市：杭州\n所在行业：技术\n所属部门：全部\n推荐理由：弹性' }],
  }
  const state = { salary, profileId: 'A' }
  t.mock.method(store, 'state', () => state)
  t.mock.method(store, 'page', spec => global.Page(spec))
  let screen
  global.Page = definition => { screen = page(definition) }
  require('../miniapp/miniprogram/pages/salary/index')
  delete global.Page
  checkBindings(screen, 'pages/salary/index')
  screen.search(event({}, '工程师'))
  assert.equal(screen.data.rows.length, 12)
  screen.more()
  screen.choose(event({ key: 'jobs' }))
  assert.equal(screen.data.query, '')
  screen.search(event({}, '杭州'))
  assert.equal(screen.data.rows[0].title, '乙')
  assert.equal(screen.data.rows[0].notes, '弹性')
  screen.choose(event({ key: 'list' }))
  assert.equal(screen.data.query, '工程师')
  assert.equal(screen.data.rows.length, 13)
  state.profileId = 'B'
  screen.onShow()
  assert.equal(screen.data.query, '')
  assert.equal(screen.data.rows.length, 12)
  screen.choose(event({ key: 'jobs' }))
  assert.equal(screen.data.query, '')
})

test('机会页等待云端确认才更新投递，失败时保留隐藏列表，旧请求不刷新新账户页面', async () => {
  let toast = '', writes = 0
  global.wx = { showToast(o) { toast = o.title } }
  const store = mockStore()
  const state = store.state()
  state.profileId = 'A'
  const home = page(listPage(store, false))
  const cloud = Promise.withResolvers()
  store.save = async (id, next) => {
    writes++
    await cloud.promise
    state.track[id] = next
  }
  const action = event({ id: '日报' })
  const pending = home.apply(action)
  await home.apply(action)
  assert.equal(home.data.saving, true)
  assert.equal(writes, 1)
  assert.equal(home.data.rows[0].applied, false)
  assert.equal(toast, '')
  cloud.resolve()
  await pending
  assert.equal(home.data.rows[0].applied, true)
  assert.equal(home.data.saving, false)
  assert.match(toast, /已标记/)
  store.hide = async () => { throw Error('云端保存失败') }
  await home.restore()
  assert.equal(home.data.hiddenCount, 1)
  assert.match(toast, /保存失败/)
  assert.equal(home.data.saving, false)
  const late = Promise.withResolvers()
  store.hide = () => late.promise
  const hiding = home.restore()
  home.onHide()
  state.profileId = 'B'
  state.track = {}
  home.onShow()
  late.resolve()
  await hiding
  assert.equal(home.data.rows[0].applied, false)
  assert.doesNotMatch(toast, /已恢复/)
})
