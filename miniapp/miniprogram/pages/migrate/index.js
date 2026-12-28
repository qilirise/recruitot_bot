const S = require('../../lib/store')
const old = require('../../lib/migration')
const transfer = require('../../lib/transfer')

S.page({
  data: { mode: 0, tabs: ['本机账户', '旧档案', '待同步'], profiles: [], selected: 0, busy: false, error: '' },
  onLoad() {
    this.values = {}
    this.setData({ name: S.account().name })
  },
  switchMode(e) {
    if (this.data.busy) return
    const mode = Number(e.currentTarget.dataset.mode)
    if (mode === this.data.mode) return
    this.values = {}
    this.setData({ mode, error: '', selected: 0, profiles: [] })
    if (mode === 1) {
      try { this.setData({ profiles: old.profiles() }) }
      catch (err) { this.setData({ error: err.message }) }
    }
  },
  input(e) { this.values[e.currentTarget.dataset.field] = e.detail.value },
  pick(e) { this.setData({ selected: Number(e.detail.value) }) },
  async submit() {
    if (this.data.busy) return
    this.setData({ busy: true, error: '' })
    const { mode, profiles, selected, tabs } = this.data
    try {
      const source = mode === 0 ? await old.unlock(this.values.username, this.values.password)
        : mode === 1 ? old.profile(profiles[selected].id) : S.pendingSource()
      if (await transfer(source, tabs[mode] + '记录', this.sessionId)) {
        this.values = {}
        wx.switchTab({ url: '/pages/profile/index' })
      }
    } catch (err) { this.setData({ error: err.message || '未完成迁移，请重试' }) }
    finally { this.setData({ busy: false }) }
  },
  onUnload() { this.values = {} }
})
