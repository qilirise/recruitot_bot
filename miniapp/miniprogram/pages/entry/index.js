const M = require('../../lib/model')
const store = require('../../lib/store')
const { decode, webUrl, toast, ask, currentItem, replaceItem } = require('../agenda/events')

function describe(row) {
  const v = row.v
  return {
    id: row.id, name: v.公司名称 || row.id,
    brief: [v.批次, v.工作地点, v.招聘岗位].filter(value => value && value !== '—').join(' · ')
  }
}

function requireUrl(raw) {
  const url = webUrl(raw)
  if (!url) throw new Error('请填写有效的 http 或 https 链接')
  return url
}

function timestamp(date, time) {
  if (!date && !time) return ''
  if (!date || !time) throw new Error('请同时填写面试日期和时间')
  // 直接使用本地时间，避免 iOS 和 Android 对日期字符串的解析差异。
  const [y, m, d] = date.split('-').map(Number)
  const [h, min] = time.split(':').map(Number)
  const value = new Date(y, m - 1, d, h, min).getTime()
  if (!Number.isFinite(value)) throw new Error('请检查面试时间')
  return value
}

store.page({
  data: {
    kind: 'entry', editing: false, fixed: false, saving: false, error: '',
    name: '', url: '', selected: null, matches: [],
    links: '', deadline: '', date: '', time: '', link: '', note: '',
    stages: M.stages, stage: 1, today: M.dateKey()
  },
  onLoad(options) {
    try {
      const state = store.state()
      this.profileId = state.profileId
      const kind = ['test', 'interview'].includes(options.kind) ? options.kind : 'entry'
      const id = decode(options.id)
      const slot = decode(options.slot)
      const info = { kind, name: decode(options.name), fixed: !!id, editing: !!slot, today: M.dateKey() }
      if (id) {
        const row = state.catalog.byId.get(id)
        if (!row && !Object.prototype.hasOwnProperty.call(state.track, id)) throw new Error('未找到原记录')
        info.selected = row ? describe(row) : { id, name: id, brief: '历史投递' }
        info.name = info.selected.name
      }
      if (slot) {
        if (!id || kind === 'entry') throw new Error('日程编号无效')
        this.event = kind === 'test' ? { test: slot } : { stage: Number(slot) }
        const item = currentItem(store.get(id), this.event)
        this.snapshot = JSON.stringify(item)
        if (kind === 'test') {
          info.links = (item.links || []).join('\n')
          info.deadline = item.deadline || ''
        } else {
          const date = M.formatTime(item.time)
          Object.assign(info, { stage: Number(slot), date: date.slice(0, 10), time: date.slice(11),
            link: item.link || '', note: item.note || '' })
        }
      }
      wx.setNavigationBarTitle({ title: kind === 'entry' ? '新增投递' : slot ? '编辑日程' : '添加日程' })
      this.setData(info)
    } catch (error) { this.setData({ error: error.message }) }
  },
  onUnload() { this.unloaded = true },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  chooseKind(e) {
    if (!this.data.editing) this.setData({ kind: e.currentTarget.dataset.kind })
  },
  search(e) {
    const name = e.detail.value
    const query = name.trim().toLowerCase()
    const matches = []
    if (query && this.data.kind !== 'entry') {
      try {
        const rows = store.state().catalog.all
        for (const row of rows) {
          if (String(row.v.公司名称 || '').toLowerCase().includes(query)) matches.push(describe(row))
          if (matches.length === 8) break
        }
      } catch (error) { toast(error.message) }
    }
    this.setData({ name, matches })
  },
  select(e) {
    if (this.data.saving) return
    const { index, id } = e.currentTarget.dataset
    const selected = this.data.matches[index]
    if (!selected || (id && id !== selected.id)) return toast('候选公司已变化，请重新选择')
    this.setData({ selected, name: selected.name, matches: [] })
  },
  clearSelection() {
    if (!this.data.fixed) this.setData({ selected: null, name: '', matches: [] })
  },
  pickStage(e) {
    if (!this.data.editing) this.setData({ stage: Number(e.detail.value) + 1 })
  },
  clearDate() {
    this.setData(this.data.kind === 'test' ? { deadline: '' } : { date: '', time: '' })
  },
  target(state) {
    const { selected, kind } = this.data
    const name = this.data.name.trim()
    if (!name) throw new Error('请填写公司名称')
    if (kind === 'entry') {
      if (state.entries.some(item => item.name === name)) throw new Error('这家公司已在自定义列表中')
      const input = this.data.url.trim()
      const url = input && requireUrl(/^[a-z]+:/i.test(input) ? input : 'https://' + input)
      const entry = store.createEntry(name, url)
      return { id: entry.id, entry }
    }
    if (selected) return { id: selected.id }
    const rows = state.catalog.all.filter(row => (row.v.公司名称 || '').trim() === name)
    if (rows.length === 1) return { id: rows[0].id }
    if (rows.length > 1) {
      this.setData({ matches: rows.map(describe) })
      throw new Error('同名公司有多个批次，请选择一条')
    }
    const entry = store.createEntry(name, '')
    return { id: entry.id, entry }
  },
  async save() {
    if (this.data.saving || this.confirming || this.unloaded) return
    try {
      const state = store.state()
      if (state.profileId !== this.profileId) throw new Error('已切换账户，请重新打开')
      const { kind, stage, date, time, deadline } = this.data
      const { id, entry } = this.target(state)
      const st = store.get(id)
      if (entry) st.applied = true
      let next = st
      const original = this.event && currentItem(st, this.event)
      if (original && this.snapshot !== JSON.stringify(original)) throw new Error('日程已变更，请重新打开')
      if (kind === 'test') {
        const urls = this.data.links.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(requireUrl)
        const links = Array.from(new Set(urls))
        if (!links.length && !deadline) throw new Error('请填写测评链接或截止日期')
        if (links.length > 5) throw new Error('最多填写 5 条测评链接')
        next = original ? replaceItem(st, this.event, { ...original, links, deadline })
          : M.setAssessments(st, [...M.assessments(st), M.newAssessment(links, deadline)])
      }
      if (kind === 'interview') {
        const link = this.data.link.trim() && requireUrl(this.data.link)
        const note = this.data.note.trim()
        const when = timestamp(date, time)
        if (!when && !link && !note) throw new Error('请填写面试时间、链接或备注')
        const item = { ...original, time: when, link, note, done: !!(original && original.done) }
        next = M.setInterview(st, stage, item)
        if (!original && st.itv[stage]) {
          this.confirming = true
          try {
            if (!await ask({
              title: '替换已有面试？',
              content: this.data.name + '已有' + M.stages[stage - 1] + '安排，替换会覆盖该轮原有信息。',
              confirmText: '替换'
            })) return
          } finally { this.confirming = false }
        }
      }
      if (this.unloaded) return
      if (store.state().profileId !== this.profileId) throw new Error('已切换账户，请重新打开')
      if (!entry && JSON.stringify(store.get(id)) !== JSON.stringify(st)) throw new Error('记录已变更，请重新打开')
      this.setData({ saving: true })
      await store.save(id, next, entry)
      if (this.unloaded || store.state().profileId !== this.profileId) return
      wx.navigateBack({
        success: () => toast('已保存到云端'),
        fail: () => wx.redirectTo({ url: '/pages/detail/index?id=' + encodeURIComponent(id) })
      })
    } catch (error) {
      if (this.unloaded) return
      this.setData({ saving: false })
      toast(error.message)
    }
  }
})
