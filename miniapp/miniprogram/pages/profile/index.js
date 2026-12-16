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
  data: { name: '', stats: [], date: '', cloud: false, wechat: false, syncing: false, updating: false },
  onShow() {
    this.refresh()
    if (this.data.wechat && S.account().pending && !S.account().conflict) {
      S.flush().catch(() => {}).finally(() => {
        if (S.account() && this.sessionId === S.state().profileId) this.refresh()
      })
    }
  },
  refresh() {
    const { catalog, track, entries, name, generatedAt } = S.state()
    const counts = M.summarize(catalog, track, entries)
    const { kind, updatedAt, pending, conflict } = S.account()
    const syncText = conflict ? '版本冲突，点此处理' : pending ? '有修改待同步' :
      updatedAt ? M.formatTime(updatedAt) : '暂无云记录'
    this.setData({ name, wechat: kind === 'wechat', syncText, date: generatedAt.slice(0, 10), cloud: S.cloudEnabled(),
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
  async logout() {
    if (this.data.syncing) return
    this.setData({ syncing: true })
    try {
      if (S.account().pending) {
        try { await S.flush() }
        catch (_) {
          const result = await dialog({ title: '还有记录未同步', content: '当前修改只暂存在本机。退出后需用同一微信重新登录处理，清理存储会丢失这些修改。建议先导出。', confirmText: '仍然退出' })
          if (!result.confirm) return
        }
      }
      S.logout()
      this.leave()
    } finally { this.setData({ syncing: false }) }
  },
  async remove() {
    const { profileId, name } = S.state()
    const result = await dialog({ title: this.data.wechat ? '删除云端记录并退出？' : '删除本机账户？',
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
  async review(data, origin, profileId = S.state().profileId) {
    checkProfile(profileId)
    const { stats, missing } = S.inspect(data)
    const summary = [stats.applied + ' 条投递', stats.assessed + ' 条测评', stats.offered + ' 个 Offer'].join('，')
    const message = missing ? '另有 ' + missing + ' 条记录在当前职位库中未匹配，原进度会保留。' : ''
    const existing = S.snapshot()
    const hasData = existing.entries.length || existing.hided.length || Object.keys(existing.track).length
    const change = hasData ? '会替换当前账户的全部进度，建议先导出备份。' : '将保存到当前账户。'
    const answer = await dialog({ title: '导入' + origin + '？', confirmText: hasData ? '确认替换' : '导入',
      content: summary + '。' + message + change + (this.data.wechat ? '确认后会同步到微信云端。' : '') })
    if (!answer.confirm) return
    checkProfile(profileId)
    S.replace(data)
    this.onShow()
    toast('记录已导入')
  },
  async importFile() {
    const { profileId } = S.state()
    if (typeof wx.chooseMessageFile !== 'function') return warn(Error('请使用支持选择聊天文件的手机微信版本'))
    const result = await dialog({ title: '从微信聊天选择备份', confirmText: '选文件',
      content: '先把网页版备份中的 data.json 或小程序导出的 JSON 发给自己的文件传输助手。文件只在本机解析，请勿发到群聊。' })
    if (!result.confirm) return
    wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'],
      success: async r => {
        try { await this.review(B.parse(await readFile(r.tempFiles[0])), '文件备份', profileId) }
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
    const fileName = '秋招日报-' + M.dateKey() + '.json'
    const filePath = wx.env.USER_DATA_PATH + '/' + fileName
    const fs = wx.getFileSystemManager()
    try {
      checkProfile(profileId)
      fs.writeFileSync(filePath, B.serialize(S.snapshot()), 'utf8')
      wx.shareFileMessage({ filePath, fileName,
        fail: e => { if (!/cancel/i.test(e.errMsg)) warn(Error('发送未完成，请在手机微信重试')) },
        complete: () => { try { fs.unlinkSync(filePath) } catch (_) {} }
      })
    } catch (error) { warn(error) }
  },
  async sync() {
    if (this.data.syncing || !this.data.wechat) return
    this.setData({ syncing: true })
    try {
      const { profileId } = S.state()
      const { conflict } = S.account()
      if (conflict) {
        const choice = await dialog({ title: '其他设备已更改记录', confirmText: '用云端版', cancelText: '保留本机',
          content: '为防止覆盖，已暂停同步。建议先导出本机记录。选择云端版本后，本机未同步的修改将丢失。' })
        if (!choice.confirm) return
        checkProfile(profileId)
      } else await S.flush()
      checkProfile(profileId)
      await S.pull(conflict)
      toast('已同步')
    } catch (err) { warn(err) } finally {
      this.setData({ syncing: false })
      if (S.account() && S.state().profileId === this.sessionId) this.refresh()
    }
  }
})
