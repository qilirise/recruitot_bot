'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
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
const data = {
  entries: [{ id: 'draft', name: '测试企业', tracked: true }],
  track: { 's2_测试.公司': { applied: true, itv: { 1: { time: 1700000000000, note: '视频面试' } } } },
  hided: ['another']
}
const put = { action: 'put', revision: 0, data }

test('备份只允许微信身份，忽略请求内伪造的身份，状态和写入均不回传数据', async () => {
  const db = database()
  const service = createService(db)
  assert.equal((await service({ ...put, openid: 'A' }, {})).ok, false)
  assert.equal((await service(put, { OPENID: 'A' })).ok, false)
  assert.equal(db.docs().size, 0)
  const first = await service(put, user)
  assert.equal(first.ok, true)
  assert.deepEqual(Object.keys(first).sort(), ['exists', 'ok', 'revision', 'updatedAt'])
  assert.equal(first.revision, 1)
  assert.equal(first.exists, true)
  assert.equal(new Date(first.updatedAt).toISOString(), first.updatedAt)
  assert.deepEqual(await service({ action: 'status' }, user), first)
  assert.deepEqual(await service({ action: 'get' }, user), { ...first, data })
  for (const other of [{ ...user, OPENID: 'B' }, { ...user, APPID: 'another' }]) {
    const result = await service({ action: 'get', ...user, openid: 'A', id: [...db.docs().keys()][0] }, other)
    assert.deepEqual(result, { ok: true, revision: 0, updatedAt: '', exists: false })
  }
})

test('同一版本的并发备份最多一次成功，删除清除快照且保留版本，旧请求不能回写', async () => {
  const db = database()
  const service = createService(db)
  const send = e => service(e, user)
  const writes = await Promise.all([send(put), send(put)])
  assert.equal(writes.filter(item => item.ok).length, 1)
  assert.equal((await send({ action: 'remove', revision: 0 })).ok, false)
  assert.equal((await send({ ...put, revision: 1 })).revision, 2)
  const result = await send({ action: 'remove', revision: 2 })
  assert.equal(result.exists, false)
  assert.equal(result.revision, 3)
  assert.deepEqual(await send({ action: 'get' }), result)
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
    { ...put, data: { ...data, entries: [{ ...data.entries[0], token: 'secret' }] } },
    { ...put, data: { ...data, hided: ['大'.repeat(160000)] } },
    { action: 'list' }
  ]) assert.equal((await service(event, user)).ok, false)
  assert.equal(db.docs().size, 0)
  db.runTransaction = async () => { throw Error('secret error') }
  const error = await service(put, user)
  assert.equal(error.ok, false)
  assert.equal(JSON.stringify(error).includes('secret'), false)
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
  const start = await feed.request('status')
  const saved = await feed.request('put', { data, revision: start.revision })
  assert.deepEqual((await feed.request('get')).data, data)
  assert.equal((await feed.request('remove', { revision: saved.revision })).exists, false)
})
