const store = require('../../lib/store')
const M = require('../../lib/model')
const { toast, eventsFor, chronological, eventUrl, actions } = require('./events')

const pageSize = 15
store.page({
  ...actions,
  data: {
    date: '', total: 0, todayCount: 0, tests: 0, interviews: 0, history: 0,
    done: false, filter: 'all', events: [], remaining: 0, saving: false
  },
  onShow() {
    const { track, profileId } = store.state()
    // 从历史或某个筛选下添加日程后，可以直接在待办中看到刚保存的记录。
    if (!this.limit || this.profileId !== profileId || (this.beforeAdd && this.beforeAdd !== track)) {
      this.limit = pageSize
      this.setData({ done: false, filter: 'all' })
    }
    this.beforeAdd = null
    this.refresh()
  },
  refresh() {
    try {
      const { track, catalog, profileId } = store.state()
      this.profileId = profileId
      const today = M.dateKey()
      const tomorrow = M.dateKey(new Date(), 1)
      const events = []
      for (const id of Object.keys(track)) {
        const row = catalog.byId.get(id)
        const name = (row && row.v.公司名称) || id
        events.push(...eventsFor(id, name, store.get(id), today, tomorrow))
      }
      events.sort(chronological)
      this.pending = events.filter(it => !it.done)
      this.history = events.filter(it => it.done).reverse()
      const tests = this.pending.filter(it => !it.stage).length
      this.setData({
        date: Number(today.slice(5, 7)) + ' 月 ' + Number(today.slice(8)) + ' 日 · 星期' + '日一二三四五六'[new Date().getDay()],
        total: this.pending.length, todayCount: this.pending.filter(it => it.today).length,
        tests, interviews: this.pending.length - tests, history: this.history.length
      })
      this.render(this.data.done, this.data.filter)
    } catch (error) {
      this.pending = this.history = []
      this.setData({ events: [], remaining: 0, total: 0, todayCount: 0, tests: 0, interviews: 0, history: 0 })
      toast(error.message)
    }
  },
  render(done, filter) {
    let rows = done ? this.history : this.pending
    if (filter === 'test') rows = rows.filter(item => !item.stage)
    if (filter === 'interview') rows = rows.filter(item => item.stage)
    if (filter === 'today') rows = rows.filter(item => item.today)
    const events = rows.slice(0, this.limit)
    this.setData({ done, filter, events, remaining: rows.length - events.length })
  },
  switchSection(e) {
    this.limit = pageSize
    this.render(e.currentTarget.dataset.tab === 'history', 'all')
  },
  filter(e) {
    this.limit = pageSize
    this.render(this.data.done, e.currentTarget.dataset.value)
  },
  more() {
    this.limit += pageSize
    this.render(this.data.done, this.data.filter)
  },
  onReachBottom() {
    if (this.data.remaining) this.more()
  },
  openDetail(e) {
    const { id } = e.currentTarget.dataset
    wx.navigateTo({ url: '/pages/detail/index?id=' + encodeURIComponent(id) })
  },
  add() {
    this.beforeAdd = store.state().track
    wx.navigateTo({ url: eventUrl(this.data.filter === 'interview' ? 'interview' : 'test') })
  }
})
