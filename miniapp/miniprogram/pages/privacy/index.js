Page({
  data: { contract: false },
  onLoad() {
    if (!wx.getPrivacySetting || !wx.openPrivacyContract) return
    wx.getPrivacySetting({
      success: result => this.setData({ contract: !!result.privacyContractName })
    })
  },
  openPolicy() {
    wx.openPrivacyContract({ fail: () => wx.showToast({ title: '暂时无法打开指引', icon: 'none' }) })
  }
})
