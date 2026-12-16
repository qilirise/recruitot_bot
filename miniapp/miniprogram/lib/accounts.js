const vault = require('./vault')
const backup = require('./backup')
const feed = require('./feed')
const legacyKey = 'recruit.profiles.v1'
const blank = () => ({ track: Object.create(null), entries: [], hided: [] })

function checkSize(raw, max = 1000000) {
  if (raw.length * 3 <= max) return
  let bytes = 0
  for (const ch of raw) {
    const n = ch.codePointAt(0)
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4
    if (bytes > max) throw Error('记录过大，请先导出并整理数据')
  }
}

function read(key) {
  try { return wx.getStorageSync(key) || '' }
  catch (_) { throw Error('本机存储不可用，请重新打开小程序') }
}

function write(key, previous, value) {
  if (read(key) !== previous) throw Error('记录已改变，请重新登录')
  if (value === previous) return
  checkSize(value)
  try {
    if (value) wx.setStorageSync(key, value)
    else wx.removeStorageSync(key)
  } catch (_) { throw Error('保存失败，请检查本机剩余空间') }
}

// 仅在用户选择迁移时读取旧记录，不把整本档案送到页面渲染层。
function legacy() {
  const raw = read(legacyKey)
  if (!raw) return { raw, profiles: [] }
  try {
    const book = JSON.parse(raw)
    const ids = new Set()
    for (const item of book.profiles) {
      if (!item.id || typeof item.id !== 'string' || !item.name || typeof item.name !== 'string' ||
          ids.has(item.id)) throw Error()
      ids.add(item.id)
    }
    if (!ids.has(book.active)) throw Error()
    return { ...book, raw }
  } catch (_) { throw Error('旧档案暂时无法读取，已保留原数据') }
}

function legacyProfiles() {
  return legacy().profiles.map(({ id, name }) => ({ id, name }))
}

function localKey(username) {
  if (!/^[\u4e00-\u9fffA-Za-z0-9_.-]{2,24}$/.test(username)) throw Error('用户名需为 2–24 位中文、字母、数字或 . _ -')
  return 'recruit.local.v1.' + username.toLowerCase()
}

async function local(name, password, register, legacyId) {
  name = name.trim()
  const key = localKey(name)
  const previous = read(key)
  if (register && previous) throw Error('用户名已在本机注册，请直接登录')
  if (!register && !previous) throw Error('本机没有此账户，请先注册。网页账户需另行导入记录')
  if (!password || (register && (password.trim().length < 8 || password.length > 64))) {
    throw Error('请填写 8–64 位密码')
  }
  const book = register && legacyId ? legacy() : null
  const picked = book && book.profiles.find(p => p.id === legacyId)
  if (book && !picked) throw Error('档案已改变，请重新选择')
  let data = picked ? backup.normalize(picked.data) : blank()
  let secret
  if (register) secret = await vault.create(password)
  else {
    try {
      secret = await vault.unlock(password, JSON.parse(previous))
      data = backup.normalize(JSON.parse(secret.plain))
      secret.plain = ''
    } catch (err) {
      if (secret) secret.destroy()
      if (/安全随机数/.test(err.message)) throw err
      throw Error('密码错误或账户数据损坏，请重试')
    }
  }
  let saved = previous
  const session = {
    kind: 'local', name, data,
    save(records) {
      const raw = JSON.stringify(secret.seal(JSON.stringify(records)))
      write(key, saved, raw)
      saved = raw
      this.data = records
    },
    remove() { write(key, saved, '') },
    close() { secret.destroy() }
  }
  try {
    if (read(key) !== previous || (book && read(legacyKey) !== book.raw)) throw Error('本机记录已改变，请重试')
    if (register) session.save(data)
  } catch (err) { session.close(); throw err }
  if (picked) {
    // 账户先写入且可回读，才移除已迁移的那一份。其他档案原样保留。
    const rest = book.profiles.filter(p => p.id !== legacyId)
    const active = book.active === legacyId ? rest[0]?.id : book.active
    try {
      if (read(key) !== saved) throw Error()
      write(legacyKey, book.raw, rest.length ? JSON.stringify({ active, profiles: rest }) : '')
    } catch (_) { session.warning = '新账户已创建，旧档案未能移除。本机仍保留一份未加密的副本。' }
  }
  return session
}

// 微信账户只在本机暂存未同步的更改。版本与内容一起写入，断网、退出后仍可重试。
async function wechat() {
  const initial = await feed.request('login')
  const { accountId } = initial
  if (!/^[0-9a-f]{32}$/.test(accountId) || !Number.isSafeInteger(initial.revision)) {
    throw Error('请先更新微信云函数')
  }
  const key = 'recruit.pending.v1.' + accountId
  let saved = read(key)
  let revision = initial.revision
  let data = initial.exists ? backup.normalize(initial.data) : blank()
  let conflict = false
  if (saved) {
    try {
      const pending = JSON.parse(saved)
      if (!Number.isSafeInteger(pending.revision)) throw Error()
      data = backup.normalize(pending.data)
      revision = pending.revision
      conflict = revision !== initial.revision
    } catch (_) { throw Error('本机待同步记录无法读取，未覆盖现有数据') }
  }
  let timer, sending, closed = false, removing = false
  const request = (action, params) => feed.request(action, { ...params, accountId })
  function queued(next, version) {
    const raw = next ? JSON.stringify({ revision: version, data: next }) : ''
    write(key, saved, raw)
    saved = raw
    revision = version
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => session.flush().catch(() => {}), 900)
  }
  async function drain() {
    while (!closed && saved) {
      if (conflict) throw Error('云端已有更新，请先导出本机记录，再读取云端版本')
      const payload = session.data
      const result = await request('put', { revision, data: payload })
      if (closed) return
      queued(session.data === payload ? null : session.data, result.revision)
      session.updatedAt = result.updatedAt
    }
  }
  const session = {
    kind: 'wechat', name: '微信用户 · ' + accountId.slice(-4).toUpperCase(),
    data, updatedAt: initial.updatedAt,
    get pending() { return !!saved },
    get conflict() { return conflict },
    save(records) {
      if (removing || closed) throw Error('账户正在退出，无法编辑')
      checkSize(JSON.stringify(records), 384 * 1024)
      queued(records, revision)
      this.data = records
      schedule()
    },
    flush() {
      clearTimeout(timer)
      if (!sending) {
        sending = drain().catch(err => {
          if (/云端已变化/.test(err.message)) conflict = true
          throw err
        }).finally(() => { sending = null })
      }
      return sending
    },
    async pull(discardPending) {
      if (sending) await sending
      if (closed || removing || (saved && !discardPending)) throw Error('有未同步的修改，请先保存')
      const before = this.data
      const result = await request('get')
      if (closed || removing || this.data !== before) throw Error('记录已改变，请重试')
      const next = result.exists ? backup.normalize(result.data) : blank()
      queued(null, result.revision)
      this.data = next
      this.updatedAt = result.updatedAt
      conflict = false
    },
    async remove() {
      if (closed || removing) throw Error('账户正在退出')
      removing = true
      try {
        if (sending) await sending
        if (saved) throw Error('请先处理未同步的记录')
        await request('remove', { revision })
      } catch (err) { removing = false; throw err }
    },
    close() { clearTimeout(timer); closed = true }
  }
  if (saved && !conflict) schedule()
  return session
}

module.exports = { local, wechat, legacyProfiles, checkSize }
