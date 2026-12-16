const { gunzipSync, strFromU8 } = require('./inflate')
const config = require('./config')
const cache = 'recruit.public.v1'
const cachedPart = (slot, i) => cache + '.' + slot + '.' + i
let active = false

function init() {
  active = false
  if (!config.env || !wx.cloud) return
  try {
    wx.cloud.init({ env: config.env, traceUser: false })
    active = true
  } catch (_) { active = false }
}

async function request(action, params = {}) {
  if (!active) throw Error('未连接微信云开发，请稍后重试')
  let res
  try {
    res = await wx.cloud.callFunction({ name: 'recruit', data: { ...params, action } })
  } catch (_) {
    throw Error(action === 'login' ? '微信登录失败，请检查网络或稍后重试' : '网络或云端异常，请刷新核对后重试')
  }
  if (!res.result || !res.result.ok) throw Error(res.result && res.result.message || '云端暂时不可用')
  return res.result
}

function decode(bytes) {
  if (typeof TextDecoder !== 'undefined') return strFromU8(bytes)
  // 部分手机没有 TextDecoder，逐字拼接整个职位库会长时间保留数百万个小字符串。
  const parts = []
  for (let start = 0; start < bytes.length;) {
    let end = Math.min(start + 32768, bytes.length)
    while (end < bytes.length && end > start && (bytes[end] & 0xc0) === 0x80) end--
    if (end === start) throw Error('职位库编码异常')
    // 避免切开中文或表情，将每段合为连续字符串再处理下一段。
    parts.push((' ' + strFromU8(bytes.subarray(start, end))).slice(1))
    start = end
  }
  return parts.join('')
}

function unpack(text) {
  const bytes = new Uint8Array(wx.base64ToArrayBuffer(text))
  const size = new DataView(bytes.buffer).getUint32(bytes.length - 4, true)
  if (!size || size > 16000000) throw Error('职位包大小异常')
  const data = JSON.parse(decode(gunzipSync(bytes, { out: new Uint8Array(size) })))
  if (!data.data.tabs[0].records.length || !data.secondary.records.length ||
    !Array.isArray(data.salary.list) || !Array.isArray(data.salary.jobs)) throw Error('职位库不完整')
  return data
}

function load() {
  try {
    const info = wx.getStorageSync(cache)
    if (active && info && info.parts >= 1 && info.parts <= 16) {
      const chunks = Array.from({ length: info.parts }, (_, i) => wx.getStorageSync(cachedPart(info.slot, i)))
      return { ...unpack(chunks.join('')), version: info.version, checked: info.checked }
    }
  } catch (_) { /* 损坏的公开缓存不影响账户记录。 */ }
  return { ...unpack(require('./snapshot')), version: '', checked: 0 }
}

async function fetch(version) {
  const first = await request('feed', { version, allowCached: true })
  if (first.unchanged) return null
  const { parts, version: next } = first
  if (!next || !Number.isInteger(parts) || parts < 1 || parts > 16) throw Error('职位库分片异常')
  const results = await Promise.all(Array.from({ length: parts }, (_, i) =>
    i === 0 ? first : request('feed', { version: next, index: i })))
  const chunks = results.map((item, i) => {
    if (item.version !== next || item.parts !== parts || item.index !== i || typeof item.chunk !== 'string') {
      throw Error('职位库正在更新，请重试')
    }
    return item.chunk
  })
  const decoded = unpack(chunks.join(''))
  return { ...decoded, version: next, checked: Date.now(), chunks }
}

// 新分片完整写入后再切换索引。独立于个人进度，写入失败仍可使用原版。
function persist(feed) {
  const old = wx.getStorageSync(cache)
  const slot = old && old.slot === 'a' ? 'b' : 'a'
  const { version, checked, chunks } = feed
  try {
    chunks.forEach((v, i) => wx.setStorageSync(cachedPart(slot, i), v))
    wx.setStorageSync(cache, { version, checked, slot, parts: chunks.length })
  } catch (_) {
    chunks.forEach((v, i) => { try { wx.removeStorageSync(cachedPart(slot, i)) } catch (_) {} })
    throw Error('空间不足，仍使用之前的职位库')
  }
  if (old && old.slot !== slot) {
    for (let i = 0; i < Math.min(16, old.parts); i++) {
      try { wx.removeStorageSync(cachedPart(old.slot, i)) } catch (_) {}
    }
  }
}

module.exports = { init, request, load, fetch, persist, enabled: () => active }
