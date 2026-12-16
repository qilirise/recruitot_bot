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
  return next.warning
}

function account() {
  if (!session) return null
  const { kind, name, updatedAt, pending, conflict } = session
  return { kind, name, updatedAt, pending, conflict }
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
      if (!session || (this.sessionId && this.sessionId !== generation)) {
        if (!this.redirected) wx.reLaunch({ url: '/pages/login/index' })
        this.redirected = true
        return
      }
      this.sessionId = generation
      if (spec[method]) return spec[method].apply(this, args)
    }
  }
  Page(guarded)
}

function update(patch) {
  const before = state()
  const data = { ...session.data, ...patch }
  const next = view(data, !patch.entries && before.catalog)
  session.save(data)
  current = next
}

async function pull(discardPending = false) {
  const previous = session
  await previous.pull(discardPending)
  if (session === previous) current = view(session.data)
}

async function removeAccount() {
  const previous = session
  await previous.remove()
  if (session === previous) logout()
}

function get(id) {
  const { track, catalog } = state()
  return M.progress(track, catalog.byId.get(id) || { id })
}

function save(id, progress, entry) {
  if (entry && (entry.id !== id || state().catalog.byId.has(id))) throw Error('记录已存在，请重试')
  const patch = { track: Object.assign(Object.create(null), state().track, { [id]: progress }) }
  if (entry) patch.entries = [entry, ...current.entries]
  update(patch)
}

function createEntry(name, url) {
  return { id: M.newId('en_'), name: name.trim(), url: url || '', tracked: true, createdAt: new Date().toISOString() }
}

function inspect(data) {
  accounts.checkSize(JSON.stringify(data), session?.kind === 'wechat' ? 384 * 1024 : 740000)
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
  register: (name, password, legacyId) => open(() => accounts.local(name, password, true, legacyId)),
  login: (name, password) => open(() => accounts.local(name, password, false)),
  loginWechat: () => open(accounts.wechat),
  legacyProfiles: accounts.legacyProfiles,
  flush: () => session?.flush ? session.flush() : Promise.resolve(),
  replace: data => update(backup.normalize(data)),
  snapshot: () => backup.normalize(state()),
  cloudEnabled: feed.enabled, refreshFeed,
  refreshIfDue: async () => Date.now() - source.checked >= 1800000 && refreshFeed()
}
