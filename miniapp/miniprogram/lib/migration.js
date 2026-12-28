// 仅由用户主动打开「迁移旧记录」后使用。常规登录、读写和换机不访问任何旧数据。
const backup = require('./backup')
const vault = require('./vault')
const bookKey = 'recruit.profiles.v1'

function read(key) {
  try { return wx.getStorageSync(key) || '' }
  catch (_) { throw Error('旧版存储暂时无法读取') }
}

function parse(text) {
  try { return JSON.parse(text) } catch (_) { throw Error('未能解析旧记录，已保留原件') }
}

function profiles() {
  const raw = read(bookKey)
  if (!raw) return []
  const { profiles } = parse(raw)
  if (!Array.isArray(profiles) || profiles.some(p => !p?.id || typeof p.name !== 'string') ||
      new Set(profiles.map(p => p.id)).size !== profiles.length) throw Error('旧档案异常，已保留原件')
  return profiles.map(({ id, name }) => ({ id, name }))
}

function source(key, raw, data, remainder = '') {
  return {
    data: backup.normalize(data),
    clear() {
      if (read(key) !== raw) throw Error('迁移期间旧记录有更改，已保留原件')
      if (remainder) wx.setStorageSync(key, remainder)
      else wx.removeStorageSync(key)
    }
  }
}

function profile(id) {
  const raw = read(bookKey)
  const book = parse(raw)
  const matches = book.profiles.filter(item => item.id === id)
  if (matches.length !== 1) throw Error('旧档案已变化，请重新选择')
  const rest = book.profiles.filter(item => item.id !== id)
  const active = book.active === id ? rest[0]?.id : book.active
  return source(bookKey, raw, matches[0].data, rest.length ? JSON.stringify({ ...book, active, profiles: rest }) : '')
}

async function unlock(name, password) {
  if (!name?.trim() || !password) throw Error('请填写原小程序用户名和密码')
  const key = 'recruit.local.v1.' + name.trim().toLowerCase()
  const raw = read(key)
  if (!raw) throw Error('此设备未找到旧账户。网页用户请导入网页备份')
  const secret = await vault.unlock(password, parse(raw))
  try { return source(key, raw, parse(secret.plain)) }
  finally { secret.destroy() }
}

function pending(accountId) {
  if (!/^[0-9a-f]{32}$/.test(accountId)) throw Error('请先用微信登录')
  const key = 'recruit.pending.v1.' + accountId
  const raw = read(key)
  if (!raw) throw Error('当前微信没有旧版待同步记录')
  return source(key, raw, parse(raw).data)
}

module.exports = { profiles, profile, unlock, pending }
