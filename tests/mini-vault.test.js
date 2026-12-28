const assert = require('node:assert/strict')
const { pbkdf2Sync, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const test = require('node:test')
const vault = require('../miniapp/miniprogram/lib/vault')

function miniRuntime() {
  const context = vm.createContext({
    setTimeout, BigInt: undefined, TextEncoder: undefined, TextDecoder: undefined,
    crypto: undefined, Buffer: undefined, btoa: undefined, atob: undefined, wx: {}
  })
  function load(name) {
    const source = fs.readFileSync(require.resolve('../miniapp/miniprogram/lib/' + name), 'utf8')
    context.module = { exports: {} }
    vm.runInContext('(function(){' + source + '\n})()', context)
    return context.module.exports
  }
  const primitives = load('crypto-bundle')
  context.require = name => {
    assert.equal(name, './crypto-bundle')
    return primitives
  }
  return { primitives, local: load('vault'), wx: context.wx }
}

test('无 BigInt、TextEncoder 及系统 Base64 时，PBKDF2 和 RFC 8452 C.2 向量一致', async () => {
  const { primitives: c } = miniRuntime()
  const original = '校招 · 中文测试 📝'
  assert.equal(c.decode(c.bytes(c.base64(c.encode(original)))), original)
  const salt = c.encode('test salt')
  const k = await c.pbkdf2Async(c.sha256, c.encode(original), salt, { c: 120, dkLen: 32 })
  assert.deepEqual(Buffer.from(k), pbkdf2Sync(original, salt, 120, 32, 'sha256'))
  const key = c.bytes(Buffer.from('01' + '00'.repeat(31), 'hex').toString('base64'))
  const nonce = c.bytes(Buffer.from('03' + '00'.repeat(11), 'hex').toString('base64'))
  const message = c.bytes(Buffer.from('0100000000000000', 'hex').toString('base64'))
  const sealed = c.gcmsiv(key, nonce).encrypt(message)
  assert.equal(Buffer.from(sealed).toString('hex'), 'c2ef328e5c71c83b843122130f7364b761e0b97427e3df28')
})

test('缺失或异常的微信安全随机数、空密码均不产生可写会话', async () => {
  const { local, wx } = miniRuntime()
  await assert.rejects(local.create('example passphrase'), /安全随机数/)
  wx.getRandomValues = options => options.fail()
  await assert.rejects(local.create('example passphrase'), /安全随机数/)
  wx.getRandomValues = options => options.success({ randomValues: new ArrayBuffer(1) })
  await assert.rejects(local.create('example passphrase'), /安全随机数/)
  wx.getRandomValues = options => options.success({ randomValues: new ArrayBuffer(options.length) })
  await assert.rejects(local.create(''), /密码/)
})

test('本机档案全量加密、重开、拒绝错密码和篡改，锁定后禁止再保存', async t => {
  const password = '测试档案🔑example'
  const text = JSON.stringify({ track: { test: { note: '面试会议室 · 示例' } }, entries: ['🧭'] })
  const sizes = []
  global.wx = {
    getRandomValues({ length, success }) {
      sizes.push(length)
      success({ randomValues: Uint8Array.from(randomBytes(length)).buffer })
    }
  }
  t.after(() => { delete global.wx })
  let yielded = false
  setTimeout(() => { yielded = true }, 0)
  const start = Date.now()
  const session = await vault.create(password)
  assert.ok(yielded, '密钥派生应允许其他定时任务执行')
  assert.equal(session.plain, '')
  t.diagnostic('create ' + (Date.now() - start) + ' ms')
  const a = session.seal(text)
  const b = session.seal(text)
  assert.equal(a.v, 1)
  assert.equal(a.rounds, 600000)
  assert.equal(a.salt, b.salt)
  assert.notEqual(a.nonce, b.nonce)
  assert.notEqual(a.data, b.data)
  const raw = JSON.stringify(b)
  assert.equal(raw.includes('面试会议室'), false)
  assert.equal(raw.includes(password), false)
  assert.throws(() => session.seal({}), /JSON/)
  const bulk = '测试数据'.repeat(8192)
  const time = Date.now()
  session.seal(bulk)
  t.diagnostic('seal ' + Buffer.byteLength(bulk) + ' bytes in ' + (Date.now() - time) + ' ms')
  session.destroy()
  assert.throws(() => session.seal(text), /重新解锁/)
  const before = Date.now()
  const unlocked = await vault.unlock(password, JSON.parse(raw))
  t.diagnostic('unlock ' + (Date.now() - before) + ' ms')
  assert.equal(unlocked.plain, text)
  assert.equal(JSON.stringify(unlocked), '{}')
  const next = unlocked.seal(text)
  assert.notEqual(next.nonce, a.nonce)
  assert.notEqual(next.nonce, b.nonce)
  unlocked.destroy()
  unlocked.destroy()
  assert.equal(unlocked.plain, '')
  assert.throws(() => unlocked.seal(text), /重新解锁/)
  for (const patch of [{ v: 2 }, { rounds: 1 }, { rounds: 1e10 }, { salt: 'abc' }, { nonce: 'ABCD' }, { data: '====' }]) {
    await assert.rejects(vault.unlock(password, { ...b, ...patch }), /档案已损坏/)
  }
  assert.deepEqual(sizes, [28, 12])
  await assert.rejects(vault.unlock('错误密码', b), /密码不正确/)
  await assert.rejects(vault.unlock(password, { ...a, nonce: b.nonce }), /档案已损坏/)
  const altered = Buffer.from(b.data, 'base64')
  altered[0] ^= 1
  await assert.rejects(vault.unlock(password, { ...b, data: altered.toString('base64') }), /档案已损坏/)
})
