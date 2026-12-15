const S = require('../../lib/store')
const B = require('../../lib/backup')
const M = require('../../lib/model')
const toast = title => wx.showToast({ title, icon: 'none' })
const warn = error => wx.showModal({
  title: '操作未完成', content: error.message || '请稍后重试', showCancel: false
})
const dialog = options => new Promise(resolve => wx.showModal({
  confirmColor: '#096b55', ...options, success: resolve, fail: () => resolve({ confirm: false })
}))

function checkProfile(id) {
  if (S.state().profileId !== id) throw Error('当前档案已改变，请重新操作')
}

function readFile(file) {
  if (!file || !file.path || file.size > 3000000) throw Error('请选择不超过 3 MB 的 JSON 备份')
  return new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath: file.path, encoding: 'utf8', success: r => resolve(r.data),
    fail: () => reject(Error('文件无法读取，请重新选择'))
  }))
}

Page({
  data: { name: '', profiles: [], stats: [], date: '', cloud: false, syncing: false, updating: false },
  onShow() { this.refresh() },
  refresh() {
    const { catalog, track, entries, name, generatedAt } = S.state()
    const counts = M.summarize(catalog, track, entries)
    this.setData({ name, profiles: S.profiles(), date: generatedAt.slice(0, 10), cloud: S.cloudEnabled(),
      stats: [
        { label: '已投递', n: counts.applied }, { label: '已测评', n: counts.assessed },
        { label: '面试场次', n: counts.totals.reduce((a, b) => a + b, 0) }, { label: 'Offer', n: counts.offered }
      ] })
  },
  resume() {
    wx.setClipboardData({ data: 'https://rxresu.me/dashboard/resumes', fail: () => toast('复制失败') })
  },
  choose() {
    const profiles = S.profiles()
    if (profiles.length === 1) return this.create()
    const show = offset => {
      const group = profiles.slice(offset, offset + 5)
      const itemList = group.map(p => (p.id === S.state().profileId ? '当前 · ' : '') + p.name)
      if (profiles.length > offset + 5) itemList.push('下一组档案')
      wx.showActionSheet({ itemList, success: ({ tapIndex }) => {
        if (tapIndex === group.length) return show(offset + 5)
        try { S.select(group[tapIndex].id); this.refresh() } catch (err) { warn(err) }
      } })
    }
    show(0)
  },
  async create() {
    const result = await dialog({ title: '新建本机档案', editable: true, placeholderText: '例如：暑期实习' })
    if (!result.confirm) return
    try { S.addProfile(result.content || ''); this.refresh() } catch (err) { warn(err) }
  },
  async remove() {
    const { profileId, name } = S.state()
    const result = await dialog({ title: '删除本机档案？', confirmText: '删除', confirmColor: '#b74336',
      content: '将删除「' + name + '」的投递、日程和自定义记录。本机无法撤销，已导出的文件和云备份会保留。' })
    if (!result.confirm) return
    try { checkProfile(profileId); S.remove(profileId); this.refresh() } catch (err) { warn(err) }
  },
  async refreshFeed() {
    this.setData({ updating: true })
    try {
      const changed = await S.refreshFeed()
      this.refresh()
      toast(changed ? '职位库已更新' : '已是最新版本')
    } catch (err) { warn(err) } finally { this.setData({ updating: false }) }
  },
  async review(data, origin) {
    const { stats, missing } = S.inspect(data)
    const summary = [stats.applied + ' 条投递', stats.assessed + ' 条测评', stats.offered + ' 个 Offer'].join('，')
    const message = missing ? '另有 ' + missing + ' 条记录在当前职位库中未匹配，原进度会保留。' : ''
    const answer = await dialog({ title: '导入' + origin + '？', confirmText: '导入',
      content: summary + '。' + message + '将另建档案，现有数据不变。' })
    if (!answer.confirm) return
    const base = origin + ' ' + M.dateKey()
    let name = base
    let n = 1
    while (S.profiles().some(p => p.name === name)) name = base + ' (' + ++n + ')'
    S.addProfile(name, data)
    this.refresh()
    toast('已切换到新档案')
  },
  async importFile() {
    if (typeof wx.chooseMessageFile !== 'function') return warn(Error('请使用支持选择聊天文件的手机微信版本'))
    const result = await dialog({ title: '从微信聊天选择备份', confirmText: '选文件',
      content: '先把网页版备份中的 data.json 或小程序导出的 JSON 发给自己的文件传输助手。文件只在本机解析，请勿发到群聊。' })
    if (!result.confirm) return
    wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'],
      success: async r => {
        try { await this.review(B.parse(await readFile(r.tempFiles[0])), '文件备份') }
        catch (error) { warn(error) }
      },
      fail: e => { if (!/cancel/i.test(e.errMsg)) warn(Error('当前客户端无法选取文件，请在手机微信重试')) }
    })
  },
  async exportFile() {
    if (!wx.shareFileMessage) return warn(Error('请用支持发送文件的手机微信版本导出'))
    const result = await dialog({ title: '导出本机记录', confirmText: '继续',
      content: '文件含公司、投递进度、面试备注与相关网址。建议只发送给自己的文件传输助手。' })
    if (!result.confirm) return
    const fileName = '秋招日报-' + M.dateKey() + '.json'
    const filePath = wx.env.USER_DATA_PATH + '/' + fileName
    const fs = wx.getFileSystemManager()
    try {
      fs.writeFileSync(filePath, B.serialize(S.snapshot()), 'utf8')
      wx.shareFileMessage({ filePath, fileName,
        fail: e => { if (!/cancel/i.test(e.errMsg)) warn(Error('发送未完成，请在手机微信重试')) },
        complete: () => { try { fs.unlinkSync(filePath) } catch (_) {} }
      })
    } catch (error) { warn(error) }
  },
  remote() {
    wx.showActionSheet({
      itemList: ['备份当前档案', '恢复为新档案', '删除云端备份'],
      success: r => this.sync(['put', 'get', 'remove'][r.tapIndex])
    })
  },
  async sync(action) {
    if (this.data.syncing) return
    this.setData({ syncing: true })
    try {
      const { profileId, name } = S.state()
      const info = await S.request(action === 'get' ? 'get' : 'status')
      if (action !== 'put' && !info.exists) return toast('还没有云备份')
      if (action === 'get') return await this.review(B.normalize(info.data), '微信云备份')
      const previous = info.exists ? '上次备份于 ' + M.formatTime(info.updatedAt) + '。' : ''
      const upload = action === 'put'
      const confirm = await dialog({ title: upload ? '备份到微信云端？' : '删除云端备份？',
        confirmText: upload ? '备份' : '删除', confirmColor: upload ? '#096b55' : '#b74336',
        content: previous + (upload
          ? '将上传「' + name + '」的求职进度、自定义记录、链接、日程及备注。每个微信账号保留一份云备份，会替换已有内容。'
          : '云端记录将无法恢复，本机档案会保留。') })
      if (!confirm.confirm) return
      checkProfile(profileId)
      const payload = { revision: info.revision }
      if (upload) payload.data = S.snapshot()
      await S.request(action, payload)
      toast(upload ? '云备份已更新' : '已删除云端备份')
    } catch (err) { warn(err) } finally { this.setData({ syncing: false }) }
  }
})
