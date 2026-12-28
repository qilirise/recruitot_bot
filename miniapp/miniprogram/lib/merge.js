const M = require('./model')

// 只接收 backup.normalize 输出。微信运行时未必支持 structuredClone。
function copy(snapshot) {
  const data = JSON.parse(JSON.stringify(snapshot))
  data.track = Object.assign(Object.create(null), data.track)
  return data
}

function merge(current, incoming) {
  const data = copy(current)
  const source = copy(incoming)
  const added = new Set()
  const conflicts = new Set()

  // false 可能表示主动取消，不能当作空值。未填写的字段可由另一份记录补齐。
  function fill(id, target, from, fields) {
    for (const key of fields) {
      const value = from[key]
      if (value === undefined || value === '' || target[key] === value) continue
      if (target[key] !== undefined && target[key] !== '') {
        conflicts.add(id)
      } else {
        target[key] = value
        added.add(id)
      }
    }
  }

  function testsFor(id, record) {
    const links = [...new Set([...(record.assessLinks || []), record.assessLink].filter(Boolean))]
    const tests = M.assessments({ ...record, assessLinks: links })
    // 写回时会重建首项的兼容字段。若旧字段与明细不一致，不能直接覆盖掉额外的信息。
    if (record.assessList?.length) {
      const firstLinks = new Set(tests[0].links)
      if (record.assessDeadline && record.assessDeadline !== tests[0].deadline) conflicts.add(id)
      if (links.some(url => !firstLinks.has(url))) conflicts.add(id)
    }
    return tests
  }

  const entries = new Map(data.entries.map(item => [item.id, item]))
  for (const item of source.entries) {
    const original = entries.get(item.id)
    if (original) fill(item.id, original, item, ['name', 'url', 'createdAt', 'tracked'])
    else {
      data.entries.push(item)
      added.add(item.id)
    }
  }

  for (const [id, from] of Object.entries(source.track)) {
    const target = data.track[id]
    if (!target) {
      data.track[id] = from
      added.add(id)
      continue
    }
    fill(id, target, from, ['applied', 'offer', '_imported'])
    for (const [stage, event] of Object.entries(from.itv)) {
      if (target.itv[stage]) fill(id, target.itv[stage], event, ['time', 'note', 'link', 'done'])
      else {
        target.itv[stage] = event
        added.add(id)
      }
    }

    // 旧版单个测评和新版列表走同一套逻辑，汇总完成状态由合并后的明细计算。
    const tests = testsFor(id, target)
    const incomingTests = testsFor(id, from)
    if (!incomingTests.length) {
      if (tests.length && from.assess !== undefined && from.assess !== tests.every(item => item.done)) {
        conflicts.add(id)
      } else fill(id, target, from, ['assess'])
      continue
    }
    if (!tests.length && target.assess !== undefined && target.assess !== incomingTests.every(item => item.done)) {
      conflicts.add(id)
      continue
    }
    const before = JSON.stringify(tests)
    const byId = new Map(tests.map(item => [item.id, item]))
    for (const item of incomingTests) {
      const test = byId.get(item.id)
      if (!test) {
        tests.push(item)
      } else {
        fill(id, test, item, ['deadline', 'createdAt', 'done'])
        const seen = new Set(test.links)
        for (const url of item.links) {
          if (!seen.has(url)) test.links.push(url)
          seen.add(url)
        }
      }
    }
    if (JSON.stringify(tests) !== before) {
      data.track[id] = M.setAssessments(target, tests)
      added.add(id)
    }
  }

  const hidden = new Set(data.hided)
  for (const id of source.hided) {
    if (!hidden.has(id)) added.add(id)
    hidden.add(id)
  }
  data.hided = [...hidden]
  // 一次导入作为一个整体，出现任何冲突都不返回部分合并结果。
  if (conflicts.size) return { data: copy(current), conflicts: conflicts.size, added: 0 }
  return { data, conflicts: 0, added: added.size }
}

module.exports = merge
