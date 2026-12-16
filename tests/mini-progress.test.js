const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const store = require('../miniapp/miniprogram/lib/store')
const feed = require('../miniapp/miniprogram/lib/feed')
const vault = require('../miniapp/miniprogram/lib/vault')
const M = require('../miniapp/miniprogram/lib/model')
const pages = path.join(__dirname, '../miniapp/miniprogram/pages')
const tap = dataset => ({ currentTarget: { dataset } })
const second = 's2_示例 & 校招'
const link = 'https://example.org/apply'
const records = [
  { id: 'first', v: { 公司名称: '示例', 批次: '春招' } },
  { id: second, v: { 公司名称: '示例', 批次: '秋招', 内推码: '内推码：A123', 投递链接: link, 官方公告: link } }
]
feed.load = () => ({ data: { tabs: [{ records }] }, secondary: { records: [] } })
const definitions = {}
let message, target, confirm

function page(name, options = {}) {
  if (!definitions[name]) {
    global.Page = config => { definitions[name] = config }
    require(path.join(pages, name, 'index.js'))
    delete global.Page
  }
  const def = definitions[name]
  const instance = {
    ...def, data: structuredClone(def.data),
    setData(patch) {
      assert.deepEqual(JSON.parse(JSON.stringify(patch)), patch)
      Object.assign(this.data, patch)
    }
  }
  instance.onLoad?.(options)
  instance.onShow?.()
  return instance
}

test.beforeEach(async t => {
  // 本文件只验证投递与日程在账户间的行为。真实密码和密文往返由 mini-store 覆盖。
  const session = plain => ({ plain, seal: value => ({ value }), destroy() {} })
  t.mock.method(vault, 'create', async () => session())
  t.mock.method(vault, 'unlock', async (_, data) => session(data.value))
  message = target = ''
  confirm = true
  const disk = new Map()
  global.wx = {
    getStorageSync: key => disk.get(key),
    setStorageSync: (key, data) => disk.set(key, data),
    removeStorageSync: key => disk.delete(key),
    setNavigationBarTitle() {},
    showToast: data => { message = data.title },
    showModal: data => data.success?.({ confirm }),
    navigateBack: data => data.success(),
    navigateTo: data => { target = data.url },
    reLaunch: data => { target = data.url },
    setClipboardData: data => { target = data.data }
  }
  store.init()
  await store.register('demo', 'testPass123')
})

test('退出后直接打开业务页面，均须先登录', () => {
  store.logout()
  for (const name of ['home', 'tracked', 'detail', 'agenda', 'entry', 'salary', 'profile']) {
    target = ''
    page(name, { id: 'first', kind: 'test' })
    assert.equal(target, '/pages/login/index', name)
    assert.equal(store.account(), null)
  }
})

test('小程序详情按批次更新，允许复制内推、切换进度和恢复隐藏', () => {
  const view = page('detail', { id: encodeURIComponent(second) })
  assert.equal(view.data.company.code, 'A123')
  assert.deepEqual(view.data.company.links.map(item => item.url), [link])
  view.copy(tap({ text: view.data.company.code }))
  assert.equal(target, 'A123')
  view.change(tap({ action: 'applied' }))
  view.change(tap({ action: 'assess' }))
  view.change(tap({ action: 'result', value: 'offered' }))
  view.change(tap({ action: 'hide' }))
  assert.deepEqual(store.state().hided, [second])
  view.change(tap({ action: 'hide' }))
  assert.deepEqual(store.state().hided, [])
  assert.equal(store.get('first').applied, false)
  assert.deepEqual(store.get(second), { applied: true, assess: true, offer: 'offered', itv: {} })
  view.add(tap({ kind: 'test' }))
  assert.equal(target, '/pages/entry/index?kind=test&id=' + encodeURIComponent(second))
})

test('小程序新增投递校验链接、补全协议并阻止重名', () => {
  const entry = page('entry', { name: encodeURIComponent('自定义 & A') })
  entry.setData({ url: 'javascript:alert(1)' })
  entry.save()
  assert.equal(store.state().entries.length, 0)
  entry.setData({ url: 'example.org/apply' })
  entry.save()
  assert.equal(store.state().entries[0].url, link)
  assert.equal(store.get(store.state().entries[0].id).applied, true)
  page('entry', { name: '自定义 & A' }).save()
  assert.equal(store.state().entries.length, 1)
  assert.match(message, /自定义列表/)
})

test('清空测评截止日期和清除面试时间互不影响，过期的公司候选点击不写入', () => {
  const entry = page('entry', { kind: 'test' })
  const today = M.dateKey()
  entry.setData({ deadline: today, date: today, time: '11:00' })
  entry.clearDate()
  assert.deepEqual([entry.data.deadline, entry.data.date, entry.data.time], ['', today, '11:00'])
  entry.setData({ deadline: today })
  entry.chooseKind(tap({ kind: 'interview' }))
  entry.clearDate()
  assert.deepEqual([entry.data.deadline, entry.data.date, entry.data.time], [today, '', ''])
  entry.search({ detail: { value: '示例' } })
  entry.select(tap({ index: 0, id: 'older' }))
  assert.equal(entry.data.selected, null)
})

test('日程快速重复点击不会改动相邻记录，取消新增保留原筛选，保存新增返回待办', () => {
  const today = M.dateKey()
  for (const id of ['first', second]) {
    const form = page('entry', { id, kind: 'test' })
    form.setData({ deadline: today })
    form.save()
  }
  const agenda = page('agenda')
  const button = tap({ index: 0, key: agenda.data.events[0].key })
  agenda.markEvent(button)
  agenda.markEvent(button)
  agenda.removeEvent(button)
  assert.equal(agenda.data.total, 1)
  assert.equal(agenda.data.history, 1)
  const id = agenda.data.events[0].id
  agenda.openDetail(tap({ id }))
  assert.equal(target, '/pages/detail/index?id=' + encodeURIComponent(id))
  agenda.switchSection(tap({ tab: 'history' }))
  agenda.filter(tap({ value: 'today' }))
  agenda.add()
  agenda.onShow()
  assert.equal(agenda.data.done, true)
  assert.equal(agenda.data.filter, 'today')
  agenda.add()
  const form = page('entry', { kind: 'interview', id })
  form.setData({ date: M.dateKey(new Date(), 1), time: '14:00' })
  form.save()
  agenda.onShow()
  assert.equal(agenda.data.done, false)
  assert.equal(agenda.data.filter, 'all')
  assert.equal(agenda.data.total, 2)
  assert.equal(agenda.data.interviews, 1)
})

test('同名公司手动选择批次，多次测评和多链接单独管理，保留原始记录', () => {
  const entry = page('entry', { kind: 'test' })
  entry.search({ detail: { value: '示例' } })
  entry.setData({ links: link + '\nhttps://example.org/b', deadline: M.dateKey() })
  entry.save()
  assert.match(message, /同名/)
  entry.select(tap({ index: entry.data.matches.findIndex(row => row.id === second) }))
  entry.save()
  const test2 = page('entry', { kind: 'test', id: second })
  test2.setData({ deadline: M.dateKey(new Date(), 1) })
  test2.save()
  const [one, two] = M.assessments(store.get(second))
  assert.equal(one.links.length, 2)
  const edit = page('entry', { kind: 'test', id: second, slot: two.id })
  edit.setData({ links: link })
  edit.save()
  assert.deepEqual(M.assessments(store.get(second)), [one, { ...two, links: [link] }])
  const agenda = page('agenda')
  agenda.markEvent(tap({ index: 0 }))
  assert.equal(agenda.data.total, 1)
  assert.equal(agenda.data.history, 1)
  assert.equal(store.get(second).assess, false)
  confirm = false
  agenda.removeEvent(tap({ index: 0 }))
  assert.equal(agenda.data.total, 1)
  confirm = true
  agenda.removeEvent(tap({ index: 0 }))
  assert.equal(store.get(second).assess, true)
  agenda.switchSection(tap({ tab: 'history' }))
  agenda.markEvent(tap({ index: 0 }))
  assert.equal(store.get(second).assess, false)
})

test('同日面试先于测评，支持六轮、撤销、重启登录和旧格式测评', async () => {
  const date = M.dateKey()
  store.save(second, { ...store.get(second), assessLink: link, assessDeadline: date })
  for (let stage = 1; stage <= 6; stage++) {
    const interview = page('entry', { kind: 'interview', id: second })
    interview.setData({ date, time: '1' + stage + ':00', stage, note: '携带简历' })
    interview.save()
  }
  store.init()
  assert.equal(store.account(), null)
  await store.login('demo', 'testPass123')
  const agenda = page('agenda')
  assert.equal(agenda.data.todayCount, 7)
  assert.deepEqual(agenda.data.events.map(item => item.stage), [1, 2, 3, 4, 5, 6, 0])
  assert.equal(agenda.data.events[6].test, 'a_legacy')
  const edit = page('entry', { kind: 'interview', id: second, slot: '2' })
  assert.equal(edit.data.time, '12:00')
  edit.setData({ note: '会议室二' })
  edit.save()
  assert.equal(store.get(second).itv[2].note, '会议室二')
  agenda.markEvent(tap({ index: 1 }))
  assert.equal(store.get(second).itv[2].done, true)
  agenda.switchSection(tap({ tab: 'history' }))
  agenda.markEvent(tap({ index: 0 }))
  assert.equal(store.get(second).itv[2].done, false)
  agenda.switchSection(tap({ tab: 'pending' }))
  agenda.filter(tap({ value: 'interview' }))
  agenda.removeEvent(tap({ index: 1 }))
  assert.equal(agenda.data.events.length, 5)
  assert.equal(store.get(second).itv[2], undefined)
})

test('切换账户后拒绝旧页面写入，存储失败保留原有数据', async () => {
  const entry = page('entry', { name: '本地投递' })
  store.logout()
  await store.register('second', 'anotherPass')
  entry.onShow()
  assert.equal(target, '/pages/login/index')
  entry.save()
  assert.equal(store.state().entries.length, 0)
  assert.match(message, /账户|登录/)
  const detail = page('detail', { id: 'first' })
  wx.setStorageSync = () => { throw Error('storage limit') }
  detail.change(tap({ action: 'applied' }))
  assert.equal(store.get('first').applied, false)
  assert.match(message, /保存失败/)
})

test('小程序详情、日程和表单模板引用的事件均已注册', () => {
  const shared = fs.readFileSync(path.join(pages, 'agenda/event-list.wxml'), 'utf8')
  for (const name of ['detail', 'entry', 'agenda']) {
    const view = page(name, { id: 'first' })
    const markup = fs.readFileSync(path.join(pages, name, 'index.wxml'), 'utf8') +
      (name === 'entry' ? '' : shared)
    for (const [, method] of markup.matchAll(/bind\w+="(\w+)"/g)) {
      if (name === 'detail' && method === 'openDetail') continue
      assert.equal(typeof view[method], 'function', name + ' ' + method)
    }
  }
})
