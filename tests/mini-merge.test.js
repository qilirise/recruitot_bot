const { test } = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniapp/miniprogram/lib/backup')
const M = require('../miniapp/miniprogram/lib/model')
const merge = require('../miniapp/miniprogram/lib/merge')

const snapshot = (track = {}, entries = [], hided = []) => B.normalize({ track, entries, hided })
const company = { name: '模拟招聘', id: 'en_same', tracked: true }
const url = 'https://example.org/first'
const other = 'https://example.org/second'
const when = 1820000000000

test('同名的不同批次独立，同一招聘的自建公司、隐藏和进度只计一次', () => {
  const current = snapshot({ a: { applied: true } }, [company], ['a'])
  const incoming = snapshot({
    en_same: { applied: false, offer: 'rejected' }, en_batch: { offer: 'offered' }
  }, [{ ...company, url }, { ...company, id: 'en_batch' }], ['a', 'en_same', 'en_batch', 'b'])
  const { data, conflicts, added } = merge(current, incoming)
  assert.equal(conflicts, 0)
  assert.equal(added, 3)
  assert.deepEqual(data.entries, incoming.entries)
  assert.deepEqual(data.hided, ['a', 'en_same', 'en_batch', 'b'])
  assert.equal(data.track.a.applied, true)
  assert.equal(data.track.en_same.applied, false)
  assert.equal(data.track.en_batch.offer, 'offered')
  assert.deepEqual(merge(data, incoming), { data, conflicts: 0, added: 0 })
  assert.deepEqual(merge(data, current), { data, conflicts: 0, added: 0 })
})

test('同轮面试补全时间、备注与链接，六轮并存；旧版测评兼容字段随列表更新', () => {
  const current = snapshot({ a: {
    applied: true, assessLink: url, assessDeadline: '2027-01-01',
    itv: { 1: { time: when, note: '' }, 2: { done: true, link: url } }
  } })
  const incoming = snapshot({ a: {
    offer: 'offered', assessList: [
      { id: 'a_legacy', links: [url, other], done: false },
      { id: 'new', links: [other], deadline: '2027-02-01', done: true }
    ],
    itv: { 1: { link: other, note: '投递备注' }, 3: { time: when + 1 },
      4: { time: when + 2 }, 5: { note: '小组讨论' }, 6: { done: false, link: url } }
  } })
  const before = JSON.stringify([current, incoming])
  const result = merge(current, incoming)
  assert.equal(result.conflicts, 0)
  assert.equal(result.added, 1)
  const st = result.data.track.a
  assert.equal(st.offer, 'offered')
  assert.equal(st.applied, true)
  assert.deepEqual(st.itv[1], { time: when, note: '投递备注', link: other })
  assert.deepEqual(st.itv[2], current.track.a.itv[2])
  assert.equal(Object.keys(st.itv).length, 6)
  assert.deepEqual(st.assessLinks, [url, other])
  assert.equal(st.assessDeadline, '2027-01-01')
  assert.equal(st.assess, false)
  assert.deepEqual(M.assessments(st)[1], incoming.track.a.assessList[1])
  const restored = B.parse(B.serialize(result.data))
  assert.deepEqual(restored, result.data)
  assert.deepEqual(merge(restored, incoming), { data: restored, conflicts: 0, added: 0 })
  assert.deepEqual(merge(restored, current), { data: restored, conflicts: 0, added: 0 })
  st.assessList[1].links.push('x')
  st.itv[1].note = 'x'
  assert.equal(JSON.stringify([current, incoming]), before)
})

test('冲突按招聘 ID 去重并整体回退，原件与结果互相独立', () => {
  const current = snapshot({
    en_same: { applied: false, offer: 'offered', itv: { 1: { time: when, note: '甲' } } },
    task: { assessDeadline: '2027-02-01', assessLinks: [url] }
  }, [company])
  const incoming = snapshot({
    en_same: { applied: true, offer: 'rejected', itv: { 1: { time: when + 1, note: '乙' } } },
    task: { assessDeadline: '2027-03-01', assessLink: other },
    more: { applied: true }
  }, [{ ...company, name: '另一家' }], ['new'])
  const result = merge(current, incoming)
  assert.deepEqual(result, { data: current, conflicts: 2, added: 0 })
  result.data.track.task.assessLinks.push(other)
  assert.deepEqual(current.track.task.assessLinks, [url])
})

test('明确互斥的状态、单链接、备注、完成标记和截止日均不能静默覆盖', () => {
  const round = item => ({ itv: { 6: item } })
  const detail = done => ({ assessList: [{ id: 'test', done, links: [url] }] })
  for (const [a, b] of [
    [{ applied: true }, { applied: false }],
    [{ offer: 'offered' }, { offer: 'rejected' }],
    [round({ link: url }), round({ link: other })],
    [round({ note: '甲' }), round({ note: '乙' })],
    [round({ done: false }), round({ done: true })],
    [round({ time: when }), round({ time: when + 1 })],
    [detail(false), detail(true)],
    [detail(false), { assess: true }],
    [{ assessDeadline: '2027-01-02' }, { assessDeadline: '2027-01-03' }]
  ]) {
    const first = snapshot({ row: a })
    const second = snapshot({ row: b })
    assert.deepEqual(merge(first, second), { data: first, conflicts: 1, added: 0 })
    assert.deepEqual(merge(second, first), { data: second, conflicts: 1, added: 0 })
  }
})

test('旧版单链接、多链接重复导入稳定，保留所有链接和特殊招聘 ID', () => {
  const incoming = snapshot({ toString: { assessLinks: [other], assessLink: url } })
  const current = snapshot({ toString: { assessLink: url } })
  const { data } = merge(current, incoming)
  assert.deepEqual(data.track.toString.assessLinks, [url, other])
  assert.deepEqual(merge(data, incoming), { data, conflicts: 0, added: 0 })
  assert.deepEqual(merge(data, snapshot()), { data, conflicts: 0, added: 0 })
})

test('旧备份缺少测评 ID 或含重复 ID 时，重新解析同一文件不会再增加测评', () => {
  const file = JSON.stringify({
    track: { a: { assessList: [{ links: [url] }, { id: 'a_import_0' }, { id: 'a_import_0', links: [other] }] } },
    entries: [], hided: []
  })
  const { data } = merge(snapshot(), B.parse(file))
  assert.equal(new Set(data.track.a.assessList.map(item => item.id)).size, 3)
  assert.deepEqual(merge(data, B.parse(file)), { data, conflicts: 0, added: 0 })
})
