'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { gunzipSync } = require('node:zlib')
const { createService } = require('../miniapp/cloudfunctions/recruit/service')

// 测试用内存数据库。事务串行提交、失败回滚，无需安装微信 SDK 或配置真实环境。
function database() {
  let saved = new Map()
  let tail = Promise.resolve()
  const scope = source => ({
    collection: name => ({
      doc: id => ({
        get: async () => ({ data: source.get(name + '/' + id) || null }),
        set: async ({ data }) => source.set(name + '/' + id, data)
      })
    })
  })
  return {
    collection: name => scope(saved).collection(name),
    docs: () => saved,
    runTransaction(task) {
      const next = tail.then(async () => {
        const copy = new Map(saved)
        const result = await task(scope(copy))
        saved = copy
        return { result }
      })
      tail = next.catch(() => {})
      return next
    }
  }
}

const user = { APPID: 'app', OPENID: 'A' }
// 旧版每个微信用户的文档 ID。升级后不需要复制或重命名已有数据。
const accountId = createHash('sha256').update(JSON.stringify([user.APPID, user.OPENID])).digest('hex').slice(0, 32)
const data = {
  entries: [{ id: 'draft', name: '测试企业', tracked: true }],
  track: { 's2_测试.公司': { applied: true, itv: { 1: { time: 1700000000000, note: '视频面试' } } } },
  hided: ['another']
}
const put = { action: 'put', accountId, revision: 0, data }

test('微信登录仅采用可信运行环境，首次登录不写记录，旧备份直接恢复', async () => {
  const db = database()
  const service = createService(db)
  const login = { action: 'login', ...user, openid: 'A', accountId: 'forged' }
  for (const context of [{}, { OPENID: 'A' }, { APPID: 'app' }, { ...user, OPENID: '' }]) {
    assert.equal((await service(login, context)).ok, false)
    assert.equal((await service(put, context)).ok, false)
  }
  const initial = { ok: true, accountId, revision: 0, updatedAt: '', exists: false }
  assert.deepEqual(await service(login, user), initial)
  assert.deepEqual(await service({ action: 'login' }, user), initial)
  assert.equal(db.docs().size, 0)
  const metadata = { revision: 7, updatedAt: '2026-01-02T03:04:05.000Z', exists: true }
  const doc = { ...metadata, snapshot: JSON.stringify(data) }
  db.docs().set('recruit_private/' + accountId, doc)
  assert.deepEqual(await service(login, user), { ok: true, ...metadata, accountId, data })
  assert.deepEqual([...db.docs().values()], [doc])
})

test('私有操作均要求账户匹配，切换微信或 AppID 后不能用旧账户读写、删除或创建数据', async () => {
  const db = database()
  const service = createService(db)
  const first = await service(put, user)
  assert.equal(first.ok, true)
  assert.deepEqual(Object.keys(first).sort(), ['exists', 'ok', 'revision', 'updatedAt'])
  assert.equal(first.revision, 1)
  assert.equal(first.exists, true)
  assert.equal(new Date(first.updatedAt).toISOString(), first.updatedAt)
  assert.deepEqual(await service({ action: 'status', accountId }, user), first)
  assert.deepEqual(await service({ action: 'get', accountId }, user), { ...first, data })
  for (const action of ['status', 'get', 'put', 'remove']) {
    for (const badId of [undefined, null, '', 'other', [accountId]]) {
      const result = await service({ action, accountId: badId, revision: 1, data }, user)
      assert.deepEqual(Object.keys(result).sort(), ['message', 'ok'])
      assert.equal(result.ok, false)
    }
  }
  for (const other of [{ ...user, OPENID: 'B' }, { ...user, APPID: 'another' }]) {
    const forged = { ...user, openid: user.OPENID, id: accountId, accountId }
    const session = await service({ action: 'login', ...forged }, other)
    assert.notEqual(session.accountId, accountId)
    assert.deepEqual(session, { ok: true, accountId: session.accountId, revision: 0, updatedAt: '', exists: false })
    for (const action of ['status', 'get', 'put', 'remove']) {
      const result = await service({ action, ...forged, data, revision: 0 }, other)
      assert.equal(result.ok, false)
      assert.equal(result.data, undefined)
    }
  }
  assert.equal(db.docs().size, 1)
  assert.deepEqual(await service({ action: 'login' }, user), { ...first, accountId, data })
})

test('同一版本的并发备份最多一次成功，删除清除快照且保留版本，旧请求不能回写', async () => {
  const db = database()
  const service = createService(db)
  const send = e => service({ accountId, ...e }, user)
  const writes = await Promise.all([send(put), send(put)])
  assert.equal(writes.filter(item => item.ok).length, 1)
  assert.equal((await send({ action: 'remove', revision: 0 })).ok, false)
  assert.equal((await send({ ...put, revision: 1 })).revision, 2)
  const result = await send({ action: 'remove', revision: 2 })
  assert.equal(result.exists, false)
  assert.equal(result.revision, 3)
  assert.deepEqual(await send({ action: 'get' }), result)
  assert.deepEqual(await service({ action: 'login' }, user), { ...result, accountId })
  assert.equal([...db.docs().values()][0].snapshot, undefined)
  assert.equal((await send(put)).ok, false)
  assert.equal((await send({ ...put, revision: 3 })).revision, 4)
})

test('拒绝错误版本、非法快照、隐私字段和超大对象，不能把数据库错误当首次备份', async () => {
  const db = database()
  const service = createService(db)
  for (const event of [
    { ...put, revision: '0' }, { ...put, revision: -1 }, { ...put, data: [] },
    { ...put, data: { ...data, account: 'bad' } },
    ...['token', 'password', 'passwordHash', 'passHash', 'salt'].map(key => ({
      ...put, data: { ...data, entries: [{ ...data.entries[0], [key]: 'secret' }] }
    })),
    { ...put, data: { ...data, hided: ['大'.repeat(160000)] } },
    { action: 'list', accountId }
  ]) assert.equal((await service(event, user)).ok, false)
  assert.equal(db.docs().size, 0)
  db.runTransaction = async () => { throw Error('secret error') }
  const error = await service(put, user)
  assert.equal(error.ok, false)
  assert.equal(JSON.stringify(error).includes('secret'), false)
  db.collection = () => { throw Error('secret error') }
  const loginError = await service({ action: 'login' }, user)
  assert.equal(loginError.ok, false)
  assert.deepEqual(Object.keys(loginError).sort(), ['message', 'ok'])
})

const files = ['data.js', 'data_source2.js', 'offershow_data.js']
const file = name => fs.readFileSync(path.join(__dirname, '..', name))
const read = name => {
  const js = file(name).toString('utf8').trim()
  return JSON.parse(js.slice(js.indexOf('{'), -1))
}

test('公开库只请求三个固定源，真实快照分片重组后完整，未变化时仅返回版本', async () => {
  const db = database()
  const fetched = []
  const service = createService(db, name => { fetched.push(name); return file(name) })
  const call = params => service({ action: 'feed', ...params }, user)
  const first = await call({ version: '', url: 'https://example.invalid' })
  assert.equal(first.ok, true)
  assert.ok(first.parts > 1 && first.parts <= 16)
  const { version, parts } = first
  const rows = [first]
  for (let index = 1; index < parts; index++) rows.push(await call({ version, index }))
  rows.forEach((row, index) => {
    assert.equal(row.version, version)
    assert.equal(row.index, index)
    assert.equal(row.parts, parts)
    assert.ok(row.chunk.length <= 256 * 1024)
  })
  const decoded = JSON.parse(gunzipSync(Buffer.from(rows.map(row => row.chunk).join(''), 'base64')))
  const original = read(files[0])
  assert.deepEqual(decoded.data.tabs.map(t => t.records.map(r => r.id)), original.tabs.map(t => t.records.map(r => r.id)))
  assert.deepEqual(decoded.secondary.records.map(r => r.公司名称), read(files[1]).records.map(r => r.公司名称))
  assert.deepEqual(decoded.salary.list.map(r => r.salary), read(files[2]).list.map(r => r.salary))
  assert.deepEqual(decoded.salary.jobs.map(r => r.topic_content), read(files[2]).jobs.map(r => r.topic_content))
  assert.ok(decoded.data.tabs.every(t => t.records.every(r => !('内推联系人' in r.v))))
  assert.deepEqual(await call({ version }), { ok: true, version, unchanged: true })
  for (const request of [{ index: 0, version: 'unknown' }, { index: parts, version }, { index: 0.5, version }]) {
    assert.equal((await call(request)).ok, false)
  }
  assert.deepEqual(fetched, files)
  assert.equal([...db.docs().keys()].every(key => key.startsWith('recruit_feed/')), true)
})

test('畸形公开源、执行语句、过旧版本均不能覆盖原分片，失败后限制重试', async () => {
  const db = database()
  let invalid = null
  let requests = 0
  const service = createService(db, name => {
    requests++
    if (name === 'data.js' && invalid) return invalid
    return file(name)
  })
  const first = await service({ action: 'feed' }, user)
  assert.equal(first.ok, true)
  const raw = file('data.js').toString('utf8').trim()
  for (const bytes of [
    Buffer.from('window.QIUZHAO_DATA = {"tabs":[]};'),
    Buffer.from(raw + 'globalThis.executed = true;'),
    Buffer.from(raw.replace(/"generatedAt":\s*"\d{4}/, '"generatedAt": "2000')),
    Buffer.from('<html>错误</html>')
  ]) {
    invalid = bytes
    const meta = db.docs().get('recruit_feed/manifest')
    meta.checkedAt = meta.retryAt = 0
    assert.equal((await service({ action: 'feed' }, user)).ok, false)
    const calls = requests
    assert.equal((await service({ action: 'feed' }, user)).ok, false)
    assert.equal(requests, calls)
    const cached = await service({ action: 'feed', version: '', allowCached: true }, user)
    assert.equal(cached.chunk, first.chunk)
    assert.equal((await service({ action: 'feed', version: first.version, allowCached: true }, user)).ok, false)
    const part = await service({ action: 'feed', version: first.version, index: 0 }, user)
    assert.equal(part.chunk, first.chunk)
  }
  assert.equal(globalThis.executed, undefined)
})

test('小程序客户端能解压云函数输出、持久缓存、发起备份和恢复', async t => {
  const config = require('../miniapp/miniprogram/lib/config')
  const feed = require('../miniapp/miniprogram/lib/feed')
  const original = { env: config.env, wx: global.wx }
  t.after(() => {
    config.env = original.env
    if (original.wx === undefined) delete global.wx
    else global.wx = original.wx
    delete require.cache[require.resolve('../miniapp/miniprogram/lib/feed')]
  })
  const service = createService(database(), file)
  const storage = new Map()
  config.env = 'test'
  global.wx = {
    cloud: {
      init() {},
      async callFunction({ name, data }) {
        assert.equal(name, 'recruit')
        return { result: await service(data, user) }
      }
    },
    base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(text, 'base64')).buffer,
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, val) => storage.set(key, val)
  }
  feed.init()
  const result = await feed.fetch('')
  feed.persist(result)
  const loaded = feed.load()
  assert.equal(loaded.version, result.version)
  assert.equal(loaded.data.tabs[0].records.length, read(files[0]).tabs[0].records.length)
  assert.equal(await feed.fetch(loaded.version), null)
  const start = await feed.request('login')
  const identity = { accountId: start.accountId }
  const saved = await feed.request('put', { ...identity, data, revision: start.revision })
  assert.deepEqual(await feed.request('status', identity), saved)
  assert.deepEqual((await feed.request('get', identity)).data, data)
  assert.deepEqual((await feed.request('login')).data, data)
  assert.equal((await feed.request('remove', { ...identity, revision: saved.revision })).exists, false)
})

function client(t) {
  const service = createService(database())
  const state = { identity: user, service, online: true, delay: null }
  const backup = global.wx
  const storage = t.mock.fn(() => { throw Error('账户操作不得读写本机存储') })
  global.wx = {
    getStorageSync: storage, setStorageSync: storage, removeStorageSync: storage,
    getStorage: storage, setStorage: storage, removeStorage: storage
  }
  t.after(() => {
    if (backup === undefined) delete global.wx
    else global.wx = backup
    assert.equal(storage.mock.callCount(), 0)
  })
  const feed = require('../miniapp/miniprogram/lib/feed')
  t.mock.method(feed, 'request', async (action, payload) => {
    if (!state.online) throw Error('offline')
    const identity = state.identity
    if (state.delay) await state.delay
    const result = await service({ ...payload, action }, identity)
    if (!result.ok) throw Error(result.message)
    return result
  })
  state.open = require('../miniapp/miniprogram/lib/accounts').wechat
  return state
}

test('云端确认前不更新记录，慢写期间拒绝并发操作，重登从云端恢复', async t => {
  const state = client(t)
  const account = await state.open()
  let release
  state.delay = new Promise(resolve => { release = resolve })
  const saving = account.save(data)
  assert.equal(account.busy, true)
  assert.equal(account.revision, 0)
  assert.deepEqual(account.data.entries, [])
  await assert.rejects(account.save(data), /正在处理/)
  await assert.rejects(account.pull(), /正在处理/)
  await assert.rejects(account.remove(), /正在处理/)
  release()
  await saving
  assert.equal(account.busy, false)
  assert.equal(account.revision, 1)
  assert.deepEqual(account.data, data)
  account.close()
  assert.equal(account.data, null)
  const restored = await state.open()
  assert.equal(restored.revision, 1)
  assert.deepEqual(restored.data.entries, data.entries)
  assert.deepEqual(restored.data.track['s2_测试.公司'], data.track['s2_测试.公司'])
  assert.deepEqual(restored.data.hided, data.hided)
  restored.close()
})

test('切换微信后旧会话读写与删除均失败，新账户没有上一账户的数据', async t => {
  const state = client(t)
  const original = await state.open()
  await original.save(data)
  state.identity = { ...user, OPENID: 'B' }
  await assert.rejects(original.save({ ...data, hided: ['不应写入'] }), /微信账号已变化/)
  await assert.rejects(original.pull(), /微信账号已变化/)
  await assert.rejects(original.remove(), /微信账号已变化/)
  original.close()
  const other = await state.open()
  assert.notEqual(other.accountId, accountId)
  assert.equal(other.revision, 0)
  assert.deepEqual(other.data.entries, [])
  await other.save({ ...data, hided: ['B'] })
  other.close()
  state.identity = user
  const resumed = await state.open()
  assert.deepEqual(resumed.data.hided, data.hided)
  resumed.close()
})

test('未联网时拒绝登录与读写，恢复网络后仅返回上次已确认的云端版本', async t => {
  const state = client(t)
  const device = await state.open()
  await device.save(data)
  state.online = false
  await assert.rejects(state.open(), /offline/)
  await assert.rejects(device.save({ ...data, hided: ['未确认'] }), /offline/)
  await assert.rejects(device.pull(), /offline/)
  await assert.rejects(device.remove(), /offline/)
  assert.equal(device.busy, false)
  assert.equal(device.revision, 1)
  assert.deepEqual(device.data.hided, data.hided)
  device.close()
  state.online = true
  const restored = await state.open()
  assert.equal(restored.revision, 1)
  assert.deepEqual(restored.data.hided, data.hided)
  restored.close()
})

test('删除期间拒绝编辑，空账户删除也会阻止旧设备回写，刷新后可重新保存', async t => {
  const state = client(t)
  const first = await state.open()
  const second = await state.open()
  let release
  state.delay = new Promise(resolve => { release = resolve })
  const removing = first.remove()
  await assert.rejects(first.save(data), /正在处理/)
  release()
  await removing
  first.close()
  await assert.rejects(second.save(data), /云端已变化/)
  assert.equal(second.revision, 0)
  assert.deepEqual(second.data.entries, [])
  await second.pull()
  assert.equal(second.revision, 1)
  await second.save(data)
  assert.equal(second.revision, 2)
  await second.remove()
  second.close()
  assert.equal((await state.service({ action: 'login' }, user)).exists, false)
})

test('退出后的迟到响应不得让旧会话重新持有个人记录', async t => {
  const state = client(t)
  const original = await state.open()
  let release
  state.delay = new Promise(resolve => { release = resolve })
  const saving = original.save(data)
  original.close()
  release()
  await assert.rejects(saving, /重新登录/)
  assert.equal(original.data, null)
  await assert.rejects(original.pull(), /重新登录/)
  const fresh = await state.open()
  assert.deepEqual(fresh.data.entries, data.entries)
  fresh.close()
})
