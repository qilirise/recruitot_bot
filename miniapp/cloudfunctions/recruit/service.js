'use strict'

const { createHash } = require('crypto')
const { readFeed } = require('./feed')

const failure = message => ({ ok: false, message })
const object = v => !!v && typeof v === 'object' && !Array.isArray(v)
const deny = /^(?:__proto__|prototype|constructor|token|accessToken|passHash|passwordHash|password|salt|sessionKey|openid|unionid|appSecret)$/i

// 仅收进度快照。整个快照作为 JSON 字符串存储，避免把公司名中的点号等当作数据库字段路径。
function encode(data) {
  if (!object(data) || Object.keys(data).length !== 3 || !object(data.track) ||
      !Array.isArray(data.entries) || !Array.isArray(data.hided) ||
      !data.entries.every(e => object(e) && typeof e.id === 'string' && typeof e.name === 'string') ||
      !Object.values(data.track).every(object) ||
      !data.hided.every(id => typeof id === 'string')) return null
  const json = JSON.stringify({ track: data.track, entries: data.entries, hided: data.hided }, (key, value) => {
    if (deny.test(key)) throw Error('Unexpected field')
    return value
  })
  return Buffer.byteLength(json, 'utf8') <= 384 * 1024 ? json : null
}

function status(doc) {
  if (!doc) return { ok: true, revision: 0, updatedAt: '', exists: false }
  if (!Number.isSafeInteger(doc.revision) || doc.revision < 1 ||
      typeof doc.updatedAt !== 'string' || typeof doc.exists !== 'boolean' ||
      (doc.exists && typeof doc.snapshot !== 'string')) throw Error('Invalid revision')
  return { ok: true, revision: doc.revision, updatedAt: doc.updatedAt, exists: doc.exists }
}

async function privateAction(db, id, event) {
  const { action, revision } = event
  // 登录以微信当前身份为准。其他操作要求客户端仍处于同一账户，防止切换微信后误同步。
  if (action !== 'login' && event.accountId !== id) return failure('微信账号已变化，请重新登录')
  const ref = scope => scope.collection('recruit_private').doc(id)
  if (action === 'login' || action === 'status' || action === 'get') {
    const { data } = await ref(db).get()
    const out = status(data)
    if (action === 'login') out.accountId = id
    if (action !== 'status' && out.exists) out.data = JSON.parse(data.snapshot)
    return out
  }
  if (action !== 'put' && action !== 'remove') return failure('不支持的操作')
  if (!Number.isSafeInteger(revision) || revision < 0) return failure('请先读取云端版本')
  const upload = action === 'put'
  const snapshot = upload ? encode(event.data) : null
  if (upload && !snapshot) return failure('备份格式有误或超过 384 KiB，请改用本地导出')

  // 删除时用 set 替换整份文档，不保留任何记录。递增版本阻止旧设备重新覆盖。
  const outcome = await db.runTransaction(async transaction => {
    const doc = ref(transaction)
    const current = status((await doc.get()).data)
    if (current.revision !== revision) return failure('云端已变化，请在「我的」刷新云端记录')
    // 即使当前云端为空，删除操作也会让其他设备离线排队的旧写入失效。
    const next = { revision: revision + 1, updatedAt: new Date().toISOString(), exists: upload }
    if (upload) next.snapshot = snapshot
    await doc.set({ data: next })
    return status(next)
  })
  return outcome.result || outcome
}

function createService(db, fetchSources) {
  return async (event, context) => {
    try {
      if (!object(event)) return failure('请求格式错误')
      const { APPID, OPENID } = context || {}
      if (typeof OPENID !== 'string' || !OPENID || typeof APPID !== 'string' || !APPID) {
        return failure('请从已开通云开发的微信小程序中使用')
      }
      if (event.action === 'feed') return await readFeed(db, event, fetchSources)
      // 沿用旧备份的文档 ID。客户端 accountId 只用于比对，不能指定数据库查询目标。
      const id = createHash('sha256').update(JSON.stringify([APPID, OPENID])).digest('hex').slice(0, 32)
      return await privateAction(db, id, event)
    } catch {
      // 不在响应或日志中返回 SDK 错误、文档 ID、用户输入、源文件内容。
      return failure(event && event.action === 'feed' ? '职位库暂时无法更新，请稍后重试' : '云端操作未确认，请刷新核对后重试')
    }
  }
}

module.exports = { createService }
