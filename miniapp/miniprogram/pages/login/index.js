const S = require('../../lib/store')
const ask = options => new Promise(resolve => wx.showModal({
  confirmColor: '#096b55', ...options, success: r => resolve(r.confirm), fail: () => resolve(false)
}))

Page({
  data: {
    register: false, cloud: false, busy: '', error: '', reveal: false, form: true,
    legacy: [], selected: 0, legacyError: ''
  },
  onLoad() {
    this.fields = {}
    this.setData({ cloud: S.cloudEnabled() })
    if (S.account()) this.enter()
  },
  changeMode() {
    if (this.data.busy) return
    const register = !this.data.register
    this.fields = {}
    let legacy = [], legacyError = ''
    if (register) {
      try {
        const profiles = S.legacyProfiles()
        if (profiles.length) legacy = [{ id: '', name: '不迁移，创建空账户' }, ...profiles]
      } catch (err) { legacyError = err.message }
    }
    this.setData({ form: false, error: '', reveal: false, register, legacy, selected: 0, legacyError },
      () => this.setData({ form: true }))
  },
  input(e) {
    const field = e.currentTarget.dataset.field
    this.fields[field] = e.detail.value
    if (this.data.error) this.setData({ error: '' })
  },
  choose(e) { this.setData({ selected: Number(e.detail.value) }) },
  reveal() { this.setData({ reveal: !this.data.reveal }) },
  submit() { return this.authenticate(false) },
  wechat() { return this.authenticate(true) },
  async authenticate(wechat) {
    if (this.data.busy) return
    const { register, legacy, selected } = this.data
    const { username = '', password = '', repeat = '' } = this.fields
    if (!wechat) {
      if (!username.trim() || !password) return this.setData({ error: '请填写用户名和密码' })
      if (register && password !== repeat) return this.setData({ error: '两次输入的密码不一致' })
    }
    this.setData({ busy: wechat ? 'wechat' : 'local', error: '' })
    try {
      if (wechat) {
        if (!await ask({ title: '使用微信登录并同步？', confirmText: '同意登录',
          content: '云函数将通过微信身份识别你的账户，读取并自动保存投递、日程、链接与备注。不会上传本机账户密码或自动合并本机记录。可在「我的」删除云端记录。' })) return
        await S.loginWechat()
      } else if (register) {
        const profile = legacy[selected]
        if (profile && profile.id && !await ask({ title: '迁入旧档案？', confirmText: '确认迁入',
          content: '将「' + profile.name + '」的求职记录加密保存到新账户。成功后移除这份旧档案，其他档案不受影响。请记住密码。' })) return
        const warning = await S.register(username, password, profile?.id)
        if (warning) await ask({ title: '请留意旧档案', content: warning, showCancel: false })
      } else {
        await S.login(username, password)
      }
      this.fields = {}
      this.setData({ form: false, reveal: false })
      this.enter()
    } catch (err) {
      this.setData({ error: err.message || '登录未完成，请稍后重试' })
    } finally {
      this.setData({ busy: '' })
    }
  },
  enter() {
    wx.reLaunch({ url: '/pages/home/index', fail: () => {
      S.logout()
      this.setData({ form: true, error: '首页未能打开，请重试' })
    } })
  },
  help() {
    wx.showModal({ title: '首次使用或忘记密码？', showCancel: false,
      content: '本机账户仅保存在当前微信的这台设备，无法找回密码。旧版小程序用户请在注册时选择档案。网页用户请先注册，再到「我的」导入网页版 JSON 备份。网页密码不能直接登录。' })
  },
  onUnload() { this.fields = {} }
})
