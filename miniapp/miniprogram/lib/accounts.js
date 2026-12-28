const backup = require('./backup')
const feed = require('./feed')
const blank = () => ({ track: Object.create(null), entries: [], hided: [] })

function checkSize(raw, max = 384 * 1024) {
  if (raw.length * 3 <= max) return
  let bytes = 0
  for (const ch of raw) {
    const n = ch.codePointAt(0)
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4
    if (bytes > max) throw Error('记录超过云端单份容量，未覆盖原记录')
  }
}

function snapshot(result) {
  if (!Number.isSafeInteger(result.revision) || result.revision < 0 || typeof result.exists !== 'boolean') {
    throw Error('云端响应异常，请重新登录')
  }
  return result.exists ? backup.normalize(result.data) : blank()
}

// 仅在本次会话内持有云端已确认的版本。不建立个人记录缓存、离线队列或本机登录凭据。
async function wechat() {
  const first = await feed.request('login')
  const { accountId } = first
  if (typeof accountId !== 'string' || !/^[0-9a-f]{32}$/.test(accountId)) throw Error('请先更新微信云函数')
  const request = (action, params) => feed.request(action, { ...params, accountId })
  let closed = false
  let busy = false
  async function exclusive(work) {
    if (closed) throw Error('请重新登录')
    if (busy) throw Error('云端正在处理上一项操作，请稍后重试')
    busy = true
    try {
      const result = await work()
      if (closed) throw Error('账户已退出，请重新登录核对记录')
      return result
    } finally { busy = false; if (closed) session.data = null }
  }
  const session = {
    kind: 'wechat', accountId, name: '微信用户 · ' + accountId.slice(-4).toUpperCase(),
    data: snapshot(first), revision: first.revision, updatedAt: first.updatedAt,
    get busy() { return busy },
    save(records) {
      return exclusive(async () => {
        checkSize(JSON.stringify(records))
        const revision = this.revision
        const result = await request('put', { revision, data: records })
        if (result.revision !== revision + 1 || !result.exists) throw Error('保存未确认，请刷新云端记录')
        this.revision = result.revision
        this.updatedAt = result.updatedAt
        this.data = records
      })
    },
    pull() {
      return exclusive(async () => {
        const result = await request('get')
        const next = snapshot(result)
        if (result.revision < this.revision) throw Error('未读到最新版本，请重试')
        this.revision = result.revision
        this.updatedAt = result.updatedAt
        this.data = next
      })
    },
    remove() {
      return exclusive(async () => {
        const result = await request('remove', { revision: this.revision })
        if (result.exists !== false || result.revision !== this.revision + 1) throw Error('删除未确认，请刷新核对')
      })
    },
    close() { closed = true; this.data = null }
  }
  return session
}

function guest() {
  return { kind: 'guest', name: '仅浏览', data: blank(), close() { this.data = null } }
}

module.exports = { wechat, guest, checkSize }
