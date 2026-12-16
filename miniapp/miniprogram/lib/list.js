// 发现与投递共用同一套筛选和卡片。全库索引和筛选结果留在逻辑层。
const M = require('./model')
const size = 12
const scopes = ['招聘日报', '全库', '今日新开', '近 7 天', '近 30 天']
const dates = ['all', 'all', 'today', '7d', '30d']
const statuses = ['all', 'notApplied', 'applied', 'assessed', 'interviewing', 'offered', 'rejected']
const statusLabels = ['全部进度', '未投递', '已投递', '已测评', '面试中', '已获 Offer', '未通过']

function options(rows, field) {
  const counts = new Map()
  for (const { v } of rows) {
    const name = v[field]
    if (name && typeof name === 'string' && !name.trim().startsWith('{')) {
      counts.set(name, (counts.get(name) || 0) + 1)
    }
  }
  return Array.from(counts.keys()).sort((a, b) => counts.get(b) - counts.get(a))
}

function defaults(tracked, status) {
  return { query: '', range: -1, industry: 'all', batch: 'all',
    status: tracked ? (statuses.indexOf(status) >= 2 ? status : 'applied') : 'all' }
}

function selectRows(state, filter, tracked) {
  const { catalog, hided, track } = state
  const query = filter.query.trim().toLowerCase()
  const personal = statuses.indexOf(filter.status) >= 2
  // 搜索和个人进度自动扩大到全库。用户显式指定的范围优先。
  const scope = filter.range < 0 ? (query || personal ? 1 : 0) : filter.range
  const date = dates[scope]
  let rows = scope === 1 ? catalog.all : date === 'all' ? catalog.home : catalog.daily
  rows = M.filterRows(rows, track, { ...filter, date, query })
  if (!tracked && hided.length) {
    const hidden = new Set(hided)
    rows = rows.filter(row => !hidden.has(row.id))
  }
  return { scope, rows }
}

function overview(state, tracked) {
  const { track, entries, catalog, hided } = state
  const stats = M.summarize(catalog, track, entries)
  const metrics = statuses.slice(2, tracked ? 7 : 6).map((key, i) => ({
    key, count: stats[key], label: key === 'offered' ? 'Offer' : statusLabels[i + 2],
  }))
  if (tracked) return { metrics }
  const now = new Date()
  const today = M.dateKey(now)
  const hidden = new Set(hided)
  const recent = M.filterRows(catalog.daily, track, { date: '7d' }, today).filter(r => !hidden.has(r.id))
  return {
    metrics, today: recent.filter(r => r.v.更新日期 === today).length, week: recent.length,
    stamp: (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日  ·  星期' + '日一二三四五六'[now.getDay()],
    updated: String(state.generatedAt || '').slice(5, 16).replace('T', ' '),
  }
}

function progressLabel(st) {
  if (st.offer === 'offered') return '已获 Offer'
  if (st.offer === 'rejected') return '未通过'
  if (M.interviewing(st)) return '面试中'
  if (st.assess) return '已测评'
  return M.assessments(st).length ? '待测评' : '进行中'
}

function card(row, track, tracked, today) {
  const { v, id } = row
  const st = M.progress(track, row)
  const name = String(v.公司名称 || id)
  const first = Array.from(name.trim())[0] || '企'
  const deadline = String(v.招聘截止日期 || '').trim().replace(/^(\d{4})[\s/.-]+(\d{1,2})[\s/.-]+(\d{1,2})$/,
    (_, y, m, d) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'))
  const dated = /^20\d\d-\d\d-\d\d$/.test(deadline)
  const expired = dated && deadline < today
  const time = dated ? deadline + (expired ? ' 已截止' : ' 截止') :
    deadline || (v.更新日期 ? v.更新日期 + ' 更新' : '')
  const industry = String(v.行业 || '').split(/[、/，,]/)[0]
  const location = [v.工作地点, industry].filter(x => x && x !== '—').join(' · ')
  const batch = String(v.批次 || '').trim()
  return {
    id, name, first, tone: first.charCodeAt(0) % 5, location: location || '地点待定',
    role: String(v.招聘岗位 || '岗位详见招聘公告').replace(/\s+/g, ' '),
    time, expired, tag: tracked ? progressLabel(st) : (batch.startsWith('{') ? '' : batch),
    applied: !!st.applied, outcome: st.offer || 'active',
  }
}

function toast(title) {
  wx.showToast({ title, icon: 'none' })
}

function listPage(store, tracked) {
  return {
    data: {
      tracked, scopes, statusLabels, query: '', metrics: [], rows: [], saving: false,
      scope: 0, statusIdx: tracked ? 2 : 0, batches: ['全部批次'], batchIdx: 0,
      industry: 'all', industryOpen: false, industryOptions: [], count: 0, pages: [],
    },
    onLoad() {
      this.filters = defaults(tracked)
      this.page = 1
    },
    syncProfile(profileId) {
      if (this.profileId === profileId) return
      this.profileId = profileId
      this.filters = defaults(tracked)
      this.page = 1
      this.creating = false
      if (this.data.industryOpen) this.closeIndustry()
    },
    currentProfile(expected = this.profileId) {
      if (this.data.paused || this.unloaded || !store.account()) return false
      if (expected === store.state().profileId && this.profileId === expected) return true
      this.refresh()
      toast('已切换账户，请重新操作')
      return false
    },
    onShow() {
      const { profileId, entries } = store.state()
      this.syncProfile(profileId)
      const status = tracked && store.takeFilter()
      if (status) {
        this.filters = defaults(tracked, status)
        this.page = 1
      } else if (this.creating && entries[0] && entries[0].id !== this.previousEntry) {
        // 自定义记录在全库末尾，返回时定位到刚保存的公司。
        this.filters = { ...defaults(tracked), query: entries[0].name }
        this.page = 1
      }
      this.creating = false
      this.refresh()
    },
    onHide() {
      clearTimeout(this.timer)
      // tabBar 会缓存页面。下次展示前先遮住旧卡片，连同新账户的数据一次性恢复。
      this.setData({ paused: true, query: '' })
      if (this.data.industryOpen) this.closeIndustry()
    },
    onUnload() { this.unloaded = true; clearTimeout(this.timer) },
    refresh() {
      const state = store.state()
      if (!state.catalog) return
      this.syncProfile(state.profileId)
      const meta = overview(state, tracked)
      meta.paused = false
      if (this.catalog !== state.catalog) {
        this.catalog = state.catalog
        this.industries = options(state.catalog.all, '行业')
        this.batches = options(state.catalog.all, '批次')
        meta.batches = ['全部批次', ...this.batches]
        if (!this.industries.includes(this.filters.industry)) this.filters.industry = 'all'
        if (!this.batches.includes(this.filters.batch)) this.filters.batch = 'all'
      }
      this.render(meta)
    },
    render(extra = {}) {
      clearTimeout(this.timer)
      const state = store.state()
      if (!state.catalog) return
      if (state.profileId !== this.profileId) return this.refresh()
      const f = this.filters
      const { rows, scope } = selectRows(state, f, tracked)
      this.results = rows
      const count = rows.length
      const filtered = !!(f.query || f.range !== -1 || f.industry !== 'all' ||
        f.batch !== 'all' || f.status !== (tracked ? 'applied' : 'all'))
      const total = Math.ceil(count / size)
      if (this.data.pages.length !== total) {
        extra.pages = Array.from({ length: total }, (_, i) => '第 ' + (i + 1) + ' 页')
      }
      this.draw(this.page, {
        ...extra, scope, count, filtered, hiddenCount: state.hided.length,
        query: f.query, statusIdx: statuses.indexOf(f.status), industry: f.industry,
        batchIdx: this.batches.indexOf(f.batch) + 1,
      })
    },
    draw(page, extra = {}) {
      const total = Math.ceil(this.results.length / size)
      this.page = Math.max(1, Math.min(page, total))
      const start = (this.page - 1) * size
      const today = M.dateKey()
      const { track } = store.state()
      const rows = this.results.slice(start, start + size).map(row => card(row, track, tracked, today))
      this.setData({ ...extra, page: this.page, rows })
    },
    flip(e) {
      if (!this.currentProfile()) return
      const delta = Number(e.currentTarget.dataset.delta)
      this.draw(delta ? this.page + delta : Number(e.detail.value) + 1)
      wx.pageScrollTo({ selector: '#opportunities', duration: 200 })
    },
    change(patch) {
      Object.assign(this.filters, patch)
      this.page = 1
      this.render()
    },
    search(e) {
      this.filters.query = e.detail.value
      // 先同步原生输入框，延迟的只有全库筛选。
      this.setData({ query: this.filters.query })
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.change({}), 160)
    },
    confirmSearch(e) { this.change({ query: e.detail.value }) },
    clearSearch() { this.change({ query: '' }) },
    selectScope(e) { this.change({ range: Number(e.detail.value) }) },
    selectStatus(e) { this.change({ status: statuses[e.detail.value] }) },
    selectBatch(e) { this.change({ batch: this.batches[e.detail.value - 1] || 'all' }) },
    openIndustry() {
      if (this.industries) this.setData({ industryOpen: true, industryOptions: this.industries })
    },
    searchIndustry(e) {
      const q = e.detail.value.trim().toLowerCase()
      this.setData({ industryOptions: this.industries.filter(s => s.toLowerCase().includes(q)) })
    },
    pickIndustry(e) {
      this.closeIndustry()
      this.change({ industry: e.currentTarget.dataset.name })
    },
    closeIndustry() { this.setData({ industryOpen: false, industryOptions: [] }) },
    noop() {},
    recent(e) { this.change({ ...defaults(false), range: Number(e.currentTarget.dataset.scope) }) },
    reset() { this.change(defaults(tracked)) },
    metric(e) {
      const status = e.currentTarget.dataset.status
      if (tracked) return this.change({ status })
      store.setFilter(status)
      wx.switchTab({ url: '/pages/tracked/index' })
    },
    detail(e) {
      if (!this.currentProfile()) return
      wx.navigateTo({ url: '/pages/detail/index?id=' + encodeURIComponent(e.currentTarget.dataset.id) })
    },
    entry() {
      if (!this.currentProfile()) return
      const { entries } = store.state()
      this.creating = true
      this.previousEntry = entries[0] && entries[0].id
      wx.navigateTo({ url: '/pages/entry/index?name=' + encodeURIComponent(this.filters.query.trim()) })
    },
    async write(change) {
      if (this.data.saving || !this.currentProfile()) return
      const profileId = this.profileId
      this.setData({ saving: true })
      try {
        const message = await change()
        if (!this.currentProfile(profileId)) return
        this.refresh()
        toast(message)
      } catch (err) {
        if (this.currentProfile(profileId)) toast(err.message)
      } finally {
        if (!this.unloaded) this.setData({ saving: false })
      }
    },
    apply(e) {
      const id = e.currentTarget.dataset.id
      return this.write(async () => {
        const st = store.get(id)
        await store.save(id, { ...st, applied: !st.applied })
        return st.applied ? '已取消投递标记' : '已标记投递'
      })
    },
    more(e) {
      if (this.data.saving || !this.currentProfile()) return
      const profileId = this.profileId
      const id = e.currentTarget.dataset.id
      const row = store.state().catalog.byId.get(id)
      if (!row) return
      const link = row.links.find(item => /^https?:\/\//i.test(item.url))
      wx.showActionSheet({
        itemList: link ? ['复制投递链接', '隐藏这条招聘'] : ['隐藏这条招聘'],
        success: ({ tapIndex }) => {
          if (!this.currentProfile(profileId)) return
          if (link && tapIndex === 0) return wx.setClipboardData({ data: link.url })
          return this.saveHidden(Array.from(new Set([...store.state().hided, id])))
        },
      })
    },
    saveHidden(ids) {
      return this.write(async () => {
        await store.hide(ids)
        return ids.length ? '已从机会页隐藏' : '已恢复全部招聘'
      })
    },
    restore() { return this.saveHidden([]) },
    async onPullDownRefresh() {
      try {
        const changed = await store.refreshFeed()
        if (this.data.paused) return
        this.refresh()
        toast(changed ? '招聘数据已更新' : '已是最新数据')
      } catch (err) { if (!this.data.paused) toast(err.message) }
      finally { wx.stopPullDownRefresh() }
    },
  }
}

module.exports = listPage
