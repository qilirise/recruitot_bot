const M = require('./model')
const backup = require('./backup')
const feed = require('./feed')
const accounts = require('./accounts')
let source, current, session, refreshing, filter = ''
let generation = 0

function init() {
  logout()
  feed.init()
  source = feed.load()
}

function logout() {
  generation++
  if (session) session.close()
  session = current = null
  filter = ''
}

function view(data, catalog) {
  return {
    ...data, profileId: generation, name: session.name, salary: source.salary, generatedAt: source.data.generatedAt,
    catalog: catalog || M.createCatalog(source.data, source.secondary, data.entries, data.track)
  }
}

async function open(createSession) {
  if (session) throw Error('请先退出当前账户')
  const token = ++generation
  const next = await createSession()
  if (token !== generation) { next.close(); throw Error('本次登录已取消') }
  session = next
  try { current = view(next.data) }
  catch (error) { logout(); throw error }
}

function account() {
  if (!session) return null
  const { kind, name, updatedAt, revision, busy } = session
  return { kind, name, updatedAt, revision, busy }
}

function state() {
  if (!current) throw Error('请先登录账户')
  return current
}

// 从分享、历史记录、启动参数直达页面时，也必须经过登录。
function page(spec) {
  const guarded = { ...spec }
  for (const method of ['onLoad', 'onShow']) {
    guarded[method] = function (...args) {
      const guest = session?.kind === 'guest'
      if (guest && !/^pages\/(home|detail|salary)\//.test(this.route)) logout()
      if (!session || (this.sessionId && this.sessionId !== generation)) {
        if (!this.redirected) wx.reLaunch({ url: '/pages/login/index' })
        this.redirected = true
        return
      }
      if (guest && !this.data.guest) this.setData({ guest: true })
      this.sessionId = generation
      if (spec[method]) return spec[method].apply(this, args)
    }
  }
  Page(guarded)
}

function signedIn() {
  if (session?.kind !== 'wechat') throw Error('请先用微信登录')
  return session
}

function visiblePage() {
  if (typeof getCurrentPages !== 'function') return null
  const pages = getCurrentPages()
  return pages[pages.length - 1]
}

async function update(patch) {
  const from = visiblePage()
  const active = signedIn()
  const data = { ...active.data, ...patch }
  const before = source
  await active.save(data)
  if (active !== session) throw Error('已切换账户，请重新登录核对')
  current = view(data, !patch.entries && before === source && current.catalog)
  // 表单提交时用户可能先返回列表。仅刷新新出现的只读页面，不重置正在编辑的表单。
  const now = visiblePage()
  if (now && now !== from && now.sessionId === generation && now.route !== 'pages/entry/index') now.refresh?.()
}

async function pull() {
  const active = signedIn()
  await active.pull()
  if (active !== session) throw Error('已切换账户，请重新登录核对')
  current = view(active.data)
}

async function removeAccount() {
  const active = signedIn()
  await active.remove()
  if (active !== session) throw Error('已切换账户，请重新登录核对')
  logout()
}

function get(id) {
  const { track, catalog } = state()
  return M.progress(track, catalog.byId.get(id) || { id })
}

async function save(id, progress, entry) {
  if (entry && (entry.id !== id || state().catalog.byId.has(id))) throw Error('记录已存在，请重试')
  const patch = { track: Object.assign(Object.create(null), state().track, { [id]: progress }) }
  if (entry) patch.entries = [entry, ...current.entries]
  await update(patch)
}

function createEntry(name, url) {
  return { id: M.newId('en_'), name: name.trim(), url: url || '', tracked: true, createdAt: new Date().toISOString() }
}

function inspect(data) {
  accounts.checkSize(JSON.stringify(data))
  const catalog = M.createCatalog(source.data, source.secondary, data.entries, data.track)
  const stats = M.summarize(catalog, data.track, data.entries)
  const missing = Object.keys(data.track).filter(id => !catalog.byId.has(id)).length
  return { stats, missing }
}

async function refreshFeed() {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const next = await feed.fetch(source.version)
    if (!next) { source.checked = Date.now(); return false }
    for (const name of ['data', 'secondary', 'salary']) {
      if (next[name].generatedAt < source[name].generatedAt) throw Error('保留本机较新的职位库')
    }
    const catalog = session && M.createCatalog(next.data, next.secondary, current.entries, current.track)
    feed.persist(next)
    delete next.chunks
    source = next
    if (session) current = view(session.data, catalog)
    return true
  })()
  try { return await refreshing } finally { refreshing = null }
}

module.exports = {
  init, state, save, get, createEntry, hide: ids => update({ hided: [...new Set(ids)] }),
  setFilter: value => { filter = value },
  takeFilter() { const result = filter; filter = ''; return result },
  page, account, logout, inspect, pull, removeAccount,
  loginWechat: () => open(accounts.wechat),
  browse: () => open(accounts.guest),
  pendingSource: () => require('./migration').pending(signedIn().accountId),
  replace: async data => update(backup.normalize(data)),
  snapshot: () => backup.normalize(state()),
  cloudEnabled: feed.enabled, refreshFeed,
  refreshIfDue: async () => Date.now() - source.checked >= 1800000 && refreshFeed()
}
