const store = require('../../lib/store')
const M = require('../../lib/model')
const { decode, webUrl, toast, eventsFor, chronological, eventUrl, actions } = require('../agenda/events')

function company(row) {
  const v = row.v
  const links = []
  const seen = new Set()
  function add(values, label) {
    for (const item of values) {
      const url = webUrl(item.url)
      if (!url || seen.has(url)) continue
      seen.add(url)
      const text = String(item.text || '').trim()
      const title = text && text.length <= 16 && !webUrl(text) ? text : label
      links.push({ title, url, host: url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] })
    }
  }
  add(row.links, '投递链接')
  add(row.announcements, '官方公告')
  const fields = ['行业', '企业性质', '招聘对象', '网申状态', '更新日期', '备注']
    .filter(key => v[key] && v[key] !== '—').map(key => ({ key, value: v[key] }))
  const deadline = String(v.招聘截止日期 || '').trim().replace(/^(\d{4})[\s/.-]+(\d{1,2})[\s/.-]+(\d{1,2})$/,
    (_, y, m, d) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'))
  const code = String(v.内推码 || '').trim().replace(/^内推码\s*[:：]?\s*/, '').replace(/^【([^】]+)】$/, '$1')
  const batch = String(v.批次 || '').trim()
  return {
    name: v.公司名称 || row.id, batch: batch && !batch.startsWith('{') ? batch : '招聘信息', job: v.招聘岗位 || '',
    location: v.工作地点 === '—' ? '' : v.工作地点 || '', deadline,
    expired: /^\d{4}-\d\d-\d\d$/.test(deadline) && deadline < M.dateKey(),
    code: code === '—' ? '' : code, fields, links
  }
}

store.page({
  ...actions,
  data: {
    company: null, expanded: false, applied: false, assess: false, offer: 'active',
    results: [{ id: 'active', name: '进行中' }, { id: 'offered', name: '已获 Offer' }, { id: 'rejected', name: '未通过' }],
    hidden: false, events: [], testCount: 0, error: ''
  },
  onLoad(options) { this.id = decode(options.id) },
  onShow() { this.refresh() },
  refresh() {
    try {
      const state = store.state()
      const id = this.id
      const row = state.catalog.byId.get(id)
      if (!row && !Object.prototype.hasOwnProperty.call(state.track, id)) throw new Error('没有找到这条招聘记录')
      this.profileId = state.profileId
      const info = row ? company(row) : { name: id, batch: '历史投递', job: '', fields: [], links: [] }
      const st = store.get(id)
      const events = eventsFor(id, info.name, st, M.dateKey(), M.dateKey(new Date(), 1))
      events.sort((a, b) => Number(a.done) - Number(b.done) || chronological(a, b))
      this.setData({
        company: info, applied: !!st.applied, assess: !!st.assess, offer: st.offer,
        hidden: state.hided.includes(id), events, testCount: M.assessments(st).length, error: ''
      })
    } catch (error) {
      this.setData({ company: null, events: [], error: error.message })
    }
  },
  expand() { this.setData({ expanded: !this.data.expanded }) },
  change(e) {
    try {
      const state = store.state()
      if (this.profileId !== state.profileId) throw new Error('已切换账户，请重试')
      const { action, value } = e.currentTarget.dataset
      const id = this.id
      const st = store.get(id)
      if (action === 'hide') {
        store.hide(this.data.hidden ? state.hided.filter(key => key !== id) : [...state.hided, id])
        toast(this.data.hidden ? '已在首页恢复' : '已从首页隐藏')
      } else if (action === 'applied') {
        store.save(id, { ...st, applied: !st.applied })
      } else if (action === 'assess') {
        const list = M.assessments(st).map(item => ({ ...item, done: !st.assess }))
        store.save(id, list.length ? M.setAssessments(st, list) : { ...st, assess: !st.assess })
      } else if (action === 'result') {
        store.save(id, { ...st, offer: value })
      }
      this.refresh()
    } catch (error) { toast(error.message) }
  },
  add(e) {
    wx.navigateTo({ url: eventUrl(e.currentTarget.dataset.kind, this.id) })
  }
})
