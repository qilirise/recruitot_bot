const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const { PassThrough } = require('node:stream')
const { gzipSync } = require('node:zlib')

// 单独验证下载边界，避免云端或本地缓存掩盖网络失败。所有 HTTPS 请求都在内存中响应。
const file = require.resolve('../miniapp/cloudfunctions/recruit/feed')
const source = fs.readFileSync(file, 'utf8')
const local = createRequire(file)
function request({ encoding, status = 200, body, stall = false }) {
  const req = new PassThrough()
  const res = new PassThrough()
  res.statusCode = status
  res.headers = { 'content-encoding': encoding }
  res.on('close', () => req.destroy())
  const https = {
    get(url, options, receive) {
      assert.equal(url, 'https://qilirise.github.io/recruitot_bot/data.js')
      assert.equal(options.headers['Accept-Encoding'], 'gzip')
      if (!stall) queueMicrotask(() => {
        receive(res)
        if (!res.destroyed) res.end(body)
      })
      return req
    }
  }
  let timer
  const download = vm.runInNewContext(source + '\n;download', {
    require: id => id === 'https' ? https : local(id), module: {}, Buffer,
    setTimeout(fn, delay) { timer = { fn, delay }; return timer },
    clearTimeout(handle) { assert.equal(handle, timer); timer = null }
  })
  const result = download('data.js')
  return { result, req, res, timer: () => timer }
}

test('公开源请求 gzip，也能读取未压缩的原始字节', async () => {
  const bytes = Buffer.from('公开职位')
  for (const encoding of ['gzip', 'identity', undefined]) {
    const call = request({ encoding, body: encoding === 'gzip' ? gzipSync(bytes) : bytes })
    assert.deepEqual(await call.result, bytes)
    assert.equal(call.timer(), null)
  }
})

test('拒绝重定向、不支持的编码、损坏的 gzip、传输或解压超限', async () => {
  const large = Buffer.alloc(8 * 1024 * 1024 + 1)
  for (const input of [
    { status: 302 }, { encoding: 'br' }, { encoding: 'gzip', body: Buffer.from('bad') },
    { body: large }, { encoding: 'gzip', body: gzipSync(large) }
  ]) {
    const call = request(input)
    await assert.rejects(call.result)
    assert.equal(call.res.destroyed, true)
    assert.equal(call.timer(), null)
  }
})

test('连接停滞时在两秒内主动断开并移除计时器', async () => {
  const call = request({ stall: true })
  assert.ok(call.timer().delay > 0 && call.timer().delay <= 2000)
  call.timer().fn()
  await assert.rejects(call.result, /Timeout/)
  assert.equal(call.req.destroyed, true)
  assert.equal(call.timer(), null)
})
