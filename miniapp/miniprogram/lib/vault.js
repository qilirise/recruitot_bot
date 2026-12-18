// 离线档案 v1。只持久化 seal 返回的对象，密码和会话均不得交给 setData 或存储 API。
const { pbkdf2Async, sha256, gcmsiv, encode, decode, base64, bytes } = require('./crypto-bundle')

const rounds = 600000
const aad = encode('recruit.vault.v1|PBKDF2-HMAC-SHA256|600000|AES-256-GCM-SIV')
const invalid = '密码不正确或本机档案已损坏'

async function secureRandom(length) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getRandomValues === 'function') {
      const res = await new Promise((resolve, reject) =>
        wx.getRandomValues({ length, success: resolve, fail: reject }))
      const result = new Uint8Array(res.randomValues)
      if (result.length === length) return result
    } else if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      return crypto.getRandomValues(new Uint8Array(length))
    }
  } catch (_) { /* 统一返回错误，不降级到非加密随机数。 */ }
  throw Error('无法获取安全随机数，请升级微信后重试')
}

async function derive(password, salt) {
  if (typeof password !== 'string' || !password.length) throw Error('请输入密码')
  const input = encode(password)
  try {
    return await pbkdf2Async(sha256, input, salt, { c: rounds, dkLen: 32, asyncTick: 24 })
  } finally { input.fill(0) }
}

function unpack(text) {
  if (typeof text !== 'string' || !text || text.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw Error(invalid)
  const raw = bytes(text)
  if (base64(raw) !== text) throw Error(invalid)
  return raw
}

function session(key, salt, nonce, plain) {
  // 每次解锁都使用新的 96 位随机起点，同一会话只递增低 32 位，不重复使用。
  const view = new DataView(nonce.buffer, nonce.byteOffset, nonce.byteLength)
  const start = view.getUint32(8)
  let used = 0
  const api = {
    seal(text) {
      if (!key || used >= 0x100000000) throw Error('请重新解锁本机档案')
      if (typeof text !== 'string') throw Error('请先将档案转换为 JSON 字符串')
      const plaintext = encode(text)
      try {
        view.setUint32(8, (start + used++) >>> 0)
        const sealed = gcmsiv(key, nonce, aad).encrypt(plaintext)
        return { v: 1, rounds, salt, nonce: base64(nonce), data: base64(sealed) }
      } finally { plaintext.fill(0) }
    },
    destroy() {
      if (key) key.fill(0)
      key = null
      nonce.fill(0)
      api.plain = ''
    }
  }
  // 避免无意中序列化明文，调用方在 JSON.parse 后可立即清空此属性。
  Object.defineProperty(api, 'plain', { value: plain, writable: true, enumerable: false })
  return api
}

async function create(password) {
  const random = await secureRandom(28)
  const salt = random.subarray(0, 16)
  const key = await derive(password, salt)
  return session(key, base64(salt), random.subarray(16), '')
}

async function unlock(password, blob) {
  // 在派生密钥前检查固定参数，拒绝篡改版本、降低轮数或注入超大工作量。
  if (!blob || blob.v !== 1 || blob.rounds !== rounds) throw Error(invalid)
  const salt = unpack(blob.salt)
  const nonce = unpack(blob.nonce)
  const data = unpack(blob.data)
  if (salt.length !== 16 || nonce.length !== 12 || data.length < 16) throw Error(invalid)
  const next = await secureRandom(12)
  const key = await derive(password, salt)
  let plaintext
  try {
    plaintext = gcmsiv(key, nonce, aad).decrypt(data)
    return session(key, base64(salt), next, decode(plaintext))
  } catch (_) {
    key.fill(0)
    throw Error(invalid)
  } finally {
    if (plaintext) plaintext.fill(0)
  }
}

module.exports = { create, unlock }
