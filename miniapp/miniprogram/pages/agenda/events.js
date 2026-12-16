// 详情与日程共用同一套记录标识。公司用招聘 ID，测评用测评 ID，面试用轮次。
const M = require('../../lib/model')
const store = require('../../lib/store')

function toast(title) {
  wx.showToast({ title, icon: 'none' })
}

function decode(value) {
  try { return decodeURIComponent(value || '') } catch (_) { return value }
}

function webUrl(raw) {
  const value = String(raw || '').trim()
  return /^https?:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(value) ? value : ''
}

function appointment(id, name, item, label, stage, today, tomorrow) {
  const when = stage ? M.formatTime(item.time) : (item.deadline || '')
  const date = when.slice(0, 10)
  const day = date === today ? '今天' : date === tomorrow ? '明天'
    : date.slice(0, 4) === today.slice(0, 4) ? date.slice(5).replace('-', ' 月 ') + ' 日' : date
  const key = stage ? 'i' + stage : 'a' + item.id
  const urls = stage ? [item.link] : (item.links || [])
  return {
    id, name, key: id + ':' + key + (item.done ? ':done' : ':pending'), stage, test: stage ? '' : item.id,
    done: !!item.done, label, note: stage ? (item.note || '') : '',
    links: urls.map(webUrl).filter(Boolean),
    late: !!date && !item.done && date < today,
    today: date === today,
    when: day ? day + (stage ? when.slice(10) : ' 截止') : stage ? '时间待定' : '未设截止日期',
    // 当天的测评排在有具体时间的面试之后。
    sort: (when || '9999-12-31') + (stage ? '' : ' 23:59:59')
  }
}

function eventsFor(id, name, st, today, tomorrow) {
  const events = M.assessments(st).map((item, i, list) =>
    appointment(id, name, item, list.length === 1 ? '测评' : '第 ' + (i + 1) + ' 次测评', 0, today, tomorrow))
  M.stages.forEach((label, i) => {
    const item = st.itv[i + 1]
    if (item) events.push(appointment(id, name, item, label, i + 1, today, tomorrow))
  })
  return events
}

function chronological(a, b) {
  return a.sort.localeCompare(b.sort)
}

function currentItem(st, event) {
  const item = event.stage ? st.itv[event.stage] : M.assessments(st).find(it => it.id === event.test)
  if (!item) throw new Error('日程已变更，请刷新后重试')
  return item
}

function replaceItem(st, event, next) {
  if (event.stage) return M.setInterview(st, event.stage, next)
  const items = M.assessments(st).map(it => it.id === event.test ? next : it).filter(Boolean)
  return M.setAssessments(st, items)
}

function eventUrl(kind, id, slot) {
  const query = id ? '&id=' + encodeURIComponent(id) : ''
  return '/pages/entry/index?kind=' + kind + query + (slot ? '&slot=' + encodeURIComponent(slot) : '')
}

// 微信的视图更新异步到达。快速二次点击时，同一位置可能已经是另一项日程。
function displayed(page, e) {
  const { index, key } = e.currentTarget.dataset
  const item = page.data.events[index]
  return item && (!key || key === item.key) ? item : null
}

function ask(options) {
  return new Promise(resolve => wx.showModal({
    ...options, success: result => resolve(result.confirm), fail: () => resolve(false)
  }))
}

// 同一页面的进度与日程共用提交锁。只有云端确认且账户未变化才能刷新。
async function write(page, change) {
  if (page.data.saving || page.unloaded) return
  const profileId = page.profileId
  page.setData({ saving: true })
  try {
    if (store.state().profileId !== profileId) throw new Error('已切换账户，请刷新后重试')
    const message = await change()
    if (page.unloaded || store.state().profileId !== profileId || page.profileId !== profileId) return
    page.refresh()
    if (message) toast(message)
  } catch (error) {
    if (!page.unloaded) toast(error.message)
  } finally {
    if (!page.unloaded) page.setData({ saving: false })
  }
}

function update(page, event, remove, expected) {
  return write(page, async () => {
    const st = store.get(event.id)
    const item = currentItem(st, event)
    if (remove && JSON.stringify(item) !== expected) throw new Error('日程已变更，请核对后再删除')
    if (!!item.done !== event.done) throw new Error('日程状态已变更，请重试')
    const next = remove ? null : { ...item, done: !item.done }
    await store.save(event.id, replaceItem(st, event, next))
    return remove ? '已删除日程' : next.done ? '已标记完成' : '已移回待办'
  })
}

const actions = {
  onUnload() { this.unloaded = true },
  copy(e) {
    const data = e.currentTarget.dataset.text
    if (data) wx.setClipboardData({ data, fail: () => toast('复制失败，请重试') })
  },
  editEvent(e) {
    const item = displayed(this, e)
    if (!item || this.data.saving || this.confirming) return
    const kind = item.stage ? 'interview' : 'test'
    wx.navigateTo({ url: eventUrl(kind, item.id, item.stage || item.test) })
  },
  markEvent(e) {
    const item = displayed(this, e)
    if (item && !this.confirming) return update(this, item, false)
  },
  async removeEvent(e) {
    const item = displayed(this, e)
    if (!item || this.confirming || this.data.saving) return
    const profileId = this.profileId
    this.confirming = true
    try {
      if (store.state().profileId !== profileId) throw new Error('已切换账户，请重新打开')
      const expected = JSON.stringify(currentItem(store.get(item.id), item))
      const confirmed = await ask({
        title: '删除这项日程？',
        content: item.name + ' · ' + item.label + ' · ' + item.when,
        confirmText: '删除', confirmColor: '#b74336'
      })
      if (confirmed && profileId === this.profileId) return update(this, item, true, expected)
    } catch (error) {
      if (!this.unloaded) toast(error.message)
    } finally { this.confirming = false }
  }
}

module.exports = {
  toast, ask, write, decode, webUrl, eventsFor, chronological, currentItem, replaceItem, eventUrl, actions
}
