const S = require('../../lib/store')
const B = require('../../lib/backup')
const M = require('../../lib/model')
const transfer = require('../../lib/transfer')
const toast = title => wx.showToast({ title, icon: 'none' })
const warn = error => wx.showModal({
  title: '操作未完成', content: error.message || '请稍后重试', showCancel: false
})
const dialog = options => new Promise(resolve => wx.showModal({
  confirmColor: '#096b55', ...options, success: resolve, fail: () => resolve({ confirm: false })
}))

function checkProfile(id) {
  if (S.state().profileId !== id) throw Error('当前账户已改变，请重新操作')
}

function readFile(file) {
  if (!file || !file.path || file.size > 3000000) throw Error('请选择不超过 3 MB 的 JSON 备份')
  return new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath: file.path, encoding: 'utf8', success: r => resolve(r.data),
    fail: () => reject(Error('文件无法读取，请重新选择'))
  }))
}

S.page({
  data: { name: '', stats: [], date: '', syncing: false, updating: false },
  onShow() { this.refresh() },
  refresh() {
    const { catalog, track, entries, name, generatedAt } = S.state()
    const counts = M.summarize(catalog, track, entries)
    const { updatedAt } = S.account()
    const syncText = updatedAt ? M.formatTime(updatedAt) : '暂无记录'
    this.setData({ name, syncText, date: generatedAt.slice(0, 10),
      stats: [
        { label: '已投递', n: counts.applied }, { label: '已测评', n: counts.assessed },
        { label: '面试场次', n: counts.totals.reduce((a, b) => a + b, 0) }, { label: 'Offer', n: counts.offered }
      ] })
  },
  resume() {
    wx.setClipboardData({ data: 'https://rxresu.me/dashboard/resumes', fail: () => toast('复制失败') })
  },
  leave() {
    wx.reLaunch({ url: '/pages/login/index' })
  },
  logout() {
    if (this.data.syncing || S.account().busy) return toast('请稍候，云端正在处理')
    S.logout()
    this.leave()
  },
  async remove() {
    const { profileId, name } = S.state()
    const result = await dialog({ title: '删除云端记录并退出？',
      confirmText: '删除', confirmColor: '#b74336',
      content: '将永久删除「' + name + '」的投递、日程和自定义记录。建议先导出。其他账户及已导出的文件不受影响。' })
    if (!result.confirm) return
    this.setData({ syncing: true })
    try {
      checkProfile(profileId)
      await S.removeAccount()
      this.leave()
    } catch (err) { warn(err) } finally { this.setData({ syncing: false }) }
  },
  async refreshFeed() {
    const { profileId } = S.state()
    this.setData({ updating: true })
    try {
      const changed = await S.refreshFeed()
      if (!S.account() || S.state().profileId !== profileId) return
      this.refresh()
      toast(changed ? '职位库已更新' : '已是最新版本')
    } catch (err) { warn(err) } finally { this.setData({ updating: false }) }
  },
  async review(data, profileId) {
    this.setData({ syncing: true })
    try { await transfer({ data }, '网页记录', profileId) }
    finally {
      this.setData({ syncing: false })
      if (S.account() && S.state().profileId === this.sessionId) this.refresh()
    }
  },
  async importFile() {
    const { profileId } = S.state()
    if (typeof wx.chooseMessageFile !== 'function') return warn(Error('请使用支持选择聊天文件的手机微信版本'))
    const result = await dialog({ title: '从微信聊天选择备份', confirmText: '选文件',
      content: '在网页账户菜单选择「迁移到微信」，把下载的 JSON 发给自己的文件传输助手。也可选择原 data.json。确认后合并到当前微信账户。' })
    if (!result.confirm) return
    wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'],
      success: async r => {
        try { await this.review(B.parse(await readFile(r.tempFiles[0])), profileId) }
        catch (error) { warn(error) }
      },
      fail: e => { if (!/cancel/i.test(e.errMsg)) warn(Error('当前客户端无法选取文件，请在手机微信重试')) }
    })
  },
  async exportFile() {
    const { profileId } = S.state()
    if (!wx.shareFileMessage) return warn(Error('请用支持发送文件的手机微信版本导出'))
    const result = await dialog({ title: '导出账户记录', confirmText: '继续',
      content: '文件含公司、投递进度、面试备注与相关网址。建议只发送给自己的文件传输助手。' })
    if (!result.confirm) return
    const fileName = '秋招日报-' + M.dateKey() + '-' + Date.now() + '.json'
    const filePath = wx.env.USER_DATA_PATH + '/' + fileName
    const fs = wx.getFileSystemManager()
    try {
      checkProfile(profileId)
      await S.pull()
      checkProfile(profileId)
      this.refresh()
      fs.writeFileSync(filePath, B.serialize(S.snapshot()), 'utf8')
      wx.shareFileMessage({ filePath, fileName,
        fail: e => { if (!/cancel/i.test(e.errMsg)) warn(Error('发送未完成，请在手机微信重试')) },
        complete: () => { try { fs.unlinkSync(filePath) } catch (_) {} }
      })
    } catch (error) {
      try { fs.unlinkSync(filePath) } catch (_) {}
      warn(error)
    }
  },
  async sync() {
    if (this.data.syncing) return
    this.setData({ syncing: true })
    try {
      await S.pull()
      this.refresh()
      toast('已读取云端记录')
    } catch (err) { warn(err) } finally { this.setData({ syncing: false }) }
  }
})
