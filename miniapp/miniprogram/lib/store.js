const M = require('./model')
const backup = require('./backup')
const feed = require('./feed')
const key = 'recruit.profiles.v1'
const blank = () => ({ track: Object.create(null), entries: [], hided: [] })
let source, current, book, saved, locked, refreshing, filter = ''

function view(record, catalog) {
  const { id, name, data } = record
  return {
    ...data, profileId: id, name, salary: source.salary, generatedAt: source.data.generatedAt,
    catalog: catalog || M.createCatalog(source.data, source.secondary, data.entries, data.track)
  }
}

function emptyBook(id = 'personal') {
  return { active: id, profiles: [{ id, name: '我的秋招', data: blank() }] }
}

function init() {
  feed.init()
  source = feed.load()
  locked = false
  try {
    saved = wx.getStorageSync(key) || ''
    const raw = saved ? JSON.parse(saved) : emptyBook()
    const profiles = raw.profiles.map(r => {
      if (!r.id || !r.name) throw Error('档案不完整')
      return { id: r.id, name: r.name, data: backup.normalize(r.data) }
    })
    if (!profiles.some(p => p.id === raw.active)) throw Error('档案不存在')
    book = { active: raw.active, profiles }
    current = view(profiles.find(p => p.id === raw.active))
  } catch (_) {
    locked = true
    book = emptyBook()
    current = view(book.profiles[0])
    wx.showModal({ title: '档案暂时无法读取', content: '已暂停写入，保留原数据。请检查存储并重新打开小程序。', showCancel: false })
  }
}

function state() {
  if (!current) init()
  return current
}

// 给存储层的序列化开销留出空间。小档案直接按最坏情况判断，不遍历正文。
function checkSize(raw) {
  const max = 1000000
  if (raw.length * 3 <= max) return
  let bytes = 0
  for (const char of raw) {
    const code = char.codePointAt(0)
    bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
    if (bytes > max) throw Error('本机档案总量过大，请先导出并整理已有档案')
  }
}

function commit(next, keepCatalog = false) {
  if (locked) throw Error('本地档案异常，已暂停写入')
  const raw = JSON.stringify(next)
  checkSize(raw)
  const nextView = view(next.profiles.find(p => p.id === next.active), keepCatalog && current.catalog)
  if ((wx.getStorageSync(key) || '') !== saved) throw Error('档案已改变，请重新打开')
  try { wx.setStorageSync(key, raw) }
  catch (_) { throw Error('保存失败，请导出备份并检查剩余空间') }
  saved = raw
  book = next
  current = nextView
}

function update(patch) {
  const profiles = book.profiles.map(p => p.id !== book.active ? p : { ...p, data: { ...p.data, ...patch } })
  commit({ ...book, profiles }, !patch.entries)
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
  checkSize(JSON.stringify({ ...book, profiles: [...book.profiles, { id: 'preview', name: '导入档案', data }] }))
  const catalog = M.createCatalog(source.data, source.secondary, data.entries, data.track)
  const stats = M.summarize(catalog, data.track, data.entries)
  const missing = Object.keys(data.track).filter(id => !catalog.byId.has(id)).length
  return { stats, missing }
}

function addProfile(name, data = blank()) {
  name = String(name).trim().slice(0, 30)
  if (!name) throw Error('请填写档案名称')
  if (book.profiles.some(p => p.name === name)) throw Error('档案名称已存在')
  const id = M.newId('p')
  commit({ active: id, profiles: [...book.profiles, { id, name, data: backup.normalize(data) }] })
  filter = ''
}

function select(id) {
  if (!book.profiles.some(p => p.id === id)) throw Error('档案不存在')
  commit({ ...book, active: id })
  filter = ''
}

function remove(id) {
  const profiles = book.profiles.filter(p => p.id !== id)
  const active = id === book.active ? profiles[0]?.id : book.active
  commit(profiles.length ? { active, profiles } : emptyBook(M.newId('p')))
  filter = ''
}

async function refreshFeed() {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const next = await feed.fetch(source.version)
    if (!next) { source.checked = Date.now(); return false }
    for (const name of ['data', 'secondary', 'salary']) {
      if (next[name].generatedAt < source[name].generatedAt) throw Error('保留本机较新的职位库')
    }
    const catalog = M.createCatalog(next.data, next.secondary, current.entries, current.track)
    feed.persist(next)
    delete next.chunks
    source = next
    current = view(book.profiles.find(p => p.id === book.active), catalog)
    return true
  })()
  try { return await refreshing } finally { refreshing = null }
}

module.exports = {
  init, state, save, get, createEntry, hide: ids => update({ hided: [...new Set(ids)] }),
  setFilter: value => { filter = value },
  takeFilter() { const result = filter; filter = ''; return result },
  addProfile, select, remove, inspect,
  profiles: () => book.profiles.map(({ id, name }) => ({ id, name })),
  snapshot() {
    if (locked) throw Error('本地档案异常，请先恢复读取')
    return backup.normalize(current)
  },
  cloudEnabled: feed.enabled, request: feed.request, refreshFeed,
  refreshIfDue: async () => Date.now() - source.checked >= 1800000 && refreshFeed()
}
