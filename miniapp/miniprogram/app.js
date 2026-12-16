const store = require('./lib/store')
App({
  onLaunch() {
    store.init()
    if (wx.getUpdateManager) {
      const manager = wx.getUpdateManager()
      manager.onUpdateReady(() => wx.showModal({
        title: '新版本准备好了', content: '现在重新打开秋招日报？未保存的编辑会丢失。',
        confirmText: '重新打开', cancelText: '稍后',
        success: res => { if (res.confirm) manager.applyUpdate() }
      }))
    }
  },
  checkFeed() {
    // 自动刷新仅请求公共职位数据，不发送个人进度。
    store.refreshIfDue().then(changed => {
      const pages = getCurrentPages()
      const current = pages[pages.length - 1]
      if (changed && store.account() && current && /pages\/(home|tracked|salary|profile)\//.test(current.route) && current.refresh) current.refresh()
    }).catch(() => {})
  },
  // 页面在前台停留跨过午夜时，同时刷新日期、届别和按天筛选的结果。
  watchDay() {
    clearTimeout(this.dayTimer)
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    this.dayTimer = setTimeout(() => {
      this.watchDay()
      const pages = getCurrentPages()
      const current = pages[pages.length - 1]
      if (store.account() && current && /^pages\/(home|tracked|agenda)\//.test(current.route)) current.refresh()
    }, midnight - now)
  },
  onShow() {
    this.watchDay()
    if (!store.cloudEnabled()) return
    clearInterval(this.feedTimer)
    this.checkFeed()
    this.feedTimer = setInterval(() => this.checkFeed(), 30 * 60 * 1000)
  },
  onHide() {
    clearTimeout(this.dayTimer)
    clearInterval(this.feedTimer)
  }
})
