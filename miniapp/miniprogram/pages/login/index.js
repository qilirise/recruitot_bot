const S = require('../../lib/store')

Page({
  data: { cloud: false, busy: false, error: '' },
  onLoad() {
    if (S.account()?.kind === 'guest') S.logout()
    this.setData({ cloud: S.cloudEnabled() })
    if (S.account()) this.enter()
  },
  help() {
    wx.showModal({ title: '迁移已有记录', showCancel: false,
      content: '微信登录后进入「我的」。旧版小程序用户选择「迁移旧记录」，用原设备上的账户密码解锁。网页用户先在网页账户菜单选择「迁移到微信」，再用「导入网页版记录」选择 JSON。迁移不会上传旧密码。' })
  },
  wechat() { return this.open(false) },
  browse() { return this.open(true) },
  async open(guest) {
    if (this.data.busy) return
    this.setData({ error: '', busy: true })
    try {
      if (guest) await S.browse()
      else await S.loginWechat()
      this.enter()
    } catch (err) { this.setData({ error: err.message || '登录失败，请重试', busy: false }) }
  },
  enter() {
    wx.reLaunch({ url: '/pages/home/index', fail: () => {
      S.logout()
      this.setData({ busy: false, error: '首页未能打开，请重试' })
    } })
  }
})
