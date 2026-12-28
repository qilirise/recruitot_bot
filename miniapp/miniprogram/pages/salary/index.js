const store = require('../../lib/store')
const step = 12

function salary(item, index) {
  const amount = String(item.salary || '').trim() || '未注明薪资'
  const meta = [item.salarytype, item.xueli, item.hangye].filter(Boolean).join(' · ')
  return {
    id: item.id || String(index), title: item.company || '未注明公司', city: item.city || '',
    role: item.position || '未注明岗位', amount, long: amount.length > 20,
    notes: item.remark || '', meta: meta.replace(/\|/g, ' / '),
  }
}

function work(item, index) {
  const lines = String(item.topic_content || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  let title = item.topic_title || ''
  let city = ''
  if ((lines[0] || '').startsWith('所在城市：')) {
    city = lines.shift().slice(5).trim()
    if (title.startsWith(city + 'WLB-')) title = title.slice(city.length + 4)
    else if (title.startsWith(city + '-')) title = title.slice(city.length + 1)
  }
  const industry = (lines[0] || '').startsWith('所在行业：') ? lines.shift().slice(5).trim() : ''
  const dept = (lines[0] || '').replace(/^所[在属]部门：/, '').trim()
  if (dept && title.endsWith('-' + dept)) {
    lines.shift()
    if (dept === '全部') title = title.slice(0, -dept.length - 1)
  }
  return {
    id: item.topic_id || String(index), title: title || '未注明公司', city,
    role: industry.replace(/\|/g, ' / '), notes: lines.join('\n').replace(/^推荐理由：/, ''),
    meta: '赞同 ' + (item.like_count || 0) + '　不赞同 ' + (item.dislike_count || 0) +
      '　浏览 ' + (item.topic_view_count || 0),
  }
}

store.page({
  data: {
    jobs: false, query: '', rows: [], payCount: 0, jobCount: 0, count: 0, remaining: 0, updated: '',
  },
  onLoad() { this.profileId = null },
  onShow() { this.refresh() },
  refresh() {
    const { profileId, salary: data = {} } = store.state()
    if (!this.tabs || profileId !== this.profileId) {
      this.profileId = profileId
      this.tabs = { list: { query: '', limit: step }, jobs: { query: '', limit: step } }
      this.active = 'list'
    }
    const jobs = this.active === 'jobs'
    const { query, limit } = this.tabs[this.active]
    const needle = query.trim().toLowerCase()
    const source = data[this.active] || []
    const matches = !needle ? source : source.filter(item => {
      const text = jobs ? [item.topic_title, item.topic_content] :
        [item.company, item.position, item.city, item.xueli, item.hangye, item.salarytype]
      return text.join(' ').toLowerCase().includes(needle)
    })
    const rows = matches.slice(0, limit).map(jobs ? work : salary)
    this.setData({
      jobs, query, rows, count: matches.length, remaining: matches.length - rows.length,
      payCount: (data.list || []).length, jobCount: (data.jobs || []).length,
      updated: String(data.generatedAt || '').slice(0, 16).replace('T', ' '),
    })
  },
  choose(e) {
    this.active = e.currentTarget.dataset.key
    this.refresh()
  },
  updateQuery(query) {
    this.tabs[this.active] = { query, limit: step }
    this.refresh()
  },
  search(e) { this.updateQuery(e.detail.value) },
  clearSearch() { this.updateQuery('') },
  more() {
    this.tabs[this.active].limit += step
    this.refresh()
  },
})
