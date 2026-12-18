const store = require('./store')
const merge = require('./merge')
const backup = require('./backup')
const dialog = options => new Promise(resolve => wx.showModal({
  confirmColor: '#096b55', ...options, success: r => resolve(r.confirm), fail: () => resolve(false)
}))

function verify(owner, revision) {
  if (store.state().profileId !== owner || store.account()?.revision !== revision) {
    throw Error('账户或记录已更新，请重新核对')
  }
}

// 个人数据不进入 setData。只有经本人确认的业务字段会发送到当前微信账户。
async function transfer(source, title, owner) {
  if (store.state().profileId !== owner || store.account().kind !== 'wechat') throw Error('请重新登录')
  await store.pull()
  const { revision, name } = store.account()
  verify(owner, revision)
  const { data, conflicts, added } = merge(store.snapshot(), source.data)
  if (conflicts) throw Error('有 ' + conflicts + ' 条记录的进度或日程与云端冲突。未导入任何记录，请先导出并核对两份数据。')
  const expected = backup.normalize(data)
  const { stats, missing } = store.inspect(expected)
  if (added) {
    const text = '将向「' + name + '」新增或补充 ' + added + ' 条记录。合并后共 ' +
      stats.applied + ' 条投递、' + stats.assessed + ' 条测评、' + stats.offered + ' 个 Offer。' +
      (missing ? '另有 ' + missing + ' 条未匹配的进度会保留。' : '') + '请确认这些记录属于你。'
    if (!await dialog({ title: '迁入' + title + '？', content: text, confirmText: '合并到云端' })) return false
    verify(owner, revision)
    await store.replace(expected)
    verify(owner, revision + 1)
    await store.pull()
    verify(owner, revision + 1)
  }
  if (JSON.stringify(store.snapshot()) !== JSON.stringify(expected)) throw Error('云端回读未匹配。请刷新核对，原件已保留')
  if (source.clear && await dialog({ title: '已核对云端记录', confirmText: '移除旧份', cancelText: '保留原件',
    content: '是否移除刚迁入的旧版设备副本？这不会删除云端记录或其他账户，移除后原件无法恢复。' })) {
    const confirmed = revision + (added ? 1 : 0)
    verify(owner, confirmed)
    // 用户可能在确认窗口停留很久。删除旧副本前再核对其他设备是否已更改云记录。
    await store.pull()
    verify(owner, confirmed)
    if (JSON.stringify(store.snapshot()) !== JSON.stringify(expected)) throw Error('云端内容已变化，旧副本已保留')
    try { source.clear() } catch (_) { throw Error('云端已保存，但未能清除旧副本，请核对原件') }
  }
  wx.showToast({ title: added ? '已保存到云端' : '云端已有相同记录', icon: 'none' })
  return true
}

module.exports = transfer
