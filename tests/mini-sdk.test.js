const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const entry = require.resolve('../miniapp/cloudfunctions/recruit')
const service = require('../miniapp/cloudfunctions/recruit/service')

// 在无网络的 CI 中模拟 wx-server-sdk 的公开接口。两个首次写入允许同时读到空结果。
function runtime(env = {}) {
  const records = new Map()
  const state = { context: { APPID: 'demo', OPENID: 'first' }, records }
  const scope = transaction => ({
    collection(name) {
      assert.equal(name, 'recruit_private')
      return {
        where({ _id, revision }) {
          if (revision !== undefined) return { async update({ data }) {
            assert.equal(transaction, true)
            const old = records.get(_id)
            if (old?.revision !== revision) return { stats: { updated: 0 } }
            const next = { ...old, ...data }
            if (next.snapshot === remove) delete next.snapshot
            records.set(_id, next)
            return { stats: { updated: 1 } }
          } }
          const { $in: ids } = _id
          assert.equal(ids.length, 1)
          const [id] = ids
          return {
            limit(count) {
              assert.equal(count, 1)
              return { async get() {
                if (state.readError) throw Error('permission denied')
                return { data: records.has(id) ? [records.get(id)] : [] }
              } }
            }
          }
        },
        async add({ data }) {
          assert.equal(transaction, true)
          if (records.has(data._id)) throw Error('duplicate')
          records.set(data._id, data)
        },
        doc(id) {
          return { async set({ data }) {
            assert.equal(transaction, true)
            records.set(id, { ...data, _id: id })
          } }
        }
      }
    }
  })
  const remove = Symbol('remove')
  const cloud = {
    DYNAMIC_CURRENT_ENV: Symbol('test'),
    init(config) { assert.equal(config.env, env.TCB_ENV || this.DYNAMIC_CURRENT_ENV) },
    getWXContext: () => state.context,
    database: () => ({
      ...scope(false),
      command: { in: ids => ({ $in: ids }), remove: () => remove },
      runTransaction: callback => callback(scope(true))
    })
  }
  const modules = { 'wx-server-sdk': cloud, './service': service }
  vm.runInNewContext(fs.readFileSync(entry, 'utf8'), { exports: state, require: name => modules[name], process: { env } })
  return state
}

test('PG 文档集合首次并发创建只接受一份，过期版本不能回写，删除时清除旧快照', async () => {
  const { main, records } = runtime()
  const { accountId, revision, exists } = await main({ action: 'login' })
  assert.equal(revision, 0)
  assert.equal(exists, false)
  const put = id => main({ action: 'put', accountId, revision, data: { track: {}, entries: [], hided: [id] } })
  const results = await Promise.all([put('a'), put('b')])
  assert.equal(results.filter(result => result.ok).length, 1)
  assert.equal((await put('c')).ok, false)
  const current = await main({ action: 'get', accountId })
  assert.equal(current.revision, 1)
  assert.equal(current.data.hided[0], results[0].ok ? 'a' : 'b')
  assert.equal((await main({ action: 'remove', accountId, revision: 1 })).revision, 2)
  assert.equal(records.get(accountId).snapshot, undefined)
})

test('两个事务都读取到旧版本时只有一个能提交，另一个不能覆盖已保存内容', async () => {
  const { main } = runtime()
  const { accountId } = await main({ action: 'login' })
  const save = (revision, id) => main({ action: 'put', accountId, revision, data: { track: {}, entries: [], hided: [id] } })
  assert.equal((await save(0, 'start')).ok, true)
  const ids = ['a', 'b']
  const results = await Promise.all(ids.map(id => save(1, id)))
  assert.equal(results.filter(x => x.ok).length, 1)
  const current = await main({ action: 'login' })
  assert.equal(current.revision, 2)
  assert.equal(current.data.hided[0], ids[results.findIndex(x => x.ok)])
})

test('实例复用时重新获取微信身份，集合访问失败不能识别为空账户', async () => {
  const state = runtime({ TCB_ENV: 'sdk-test' })
  const login = { action: 'login', APPID: 'demo', OPENID: 'first' }
  const before = await state.main(login)
  state.context = { APPID: 'demo', OPENID: 'second' }
  const after = await state.main(login)
  assert.notEqual(after.accountId, before.accountId)
  assert.equal((await state.main({ action: 'get', accountId: before.accountId })).ok, false)
  state.readError = true
  assert.equal((await state.main(login)).ok, false)
  state.readError = false
  state.context = {}
  assert.equal((await state.main(login)).ok, false)
  assert.equal(state.records.size, 0)
})
