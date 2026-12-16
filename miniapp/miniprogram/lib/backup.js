const M = require('./model')
const keys = { track: 'qiuzhao27_track_v1', entries: 'qiuzhao27_entries_v1', hided: 'qiuzhao27_hided_v1' }
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const validId = value => typeof value === 'string' && value.trim() && value.length <= 500 &&
  !['__proto__', 'constructor', 'prototype'].includes(value)
const strings = list => Array.isArray(list) && list.every(v => typeof v === 'string')

function check(ok) {
  if (!ok) throw Error('备份格式不正确，未修改现有记录')
}

function pick(obj, fields) {
  const result = {}
  for (const key of fields) {
    if (obj[key] === undefined || obj[key] === null) continue
    check(typeof obj[key] === 'string' || (['time', 'createdAt'].includes(key) && Number.isFinite(obj[key])))
    result[key] = obj[key]
  }
  return result
}

// 白名单导入，忽略网页版账户标识、密码、云配置等非业务字段。
function normalize(raw) {
  check(object(raw) && object(raw.track) && Array.isArray(raw.entries) && strings(raw.hided))
  const ids = new Set()
  const entries = raw.entries.map(entry => {
    check(object(entry) && validId(entry.id) && !ids.has(entry.id) && typeof entry.name === 'string' && entry.name.trim())
    ids.add(entry.id)
    return { ...pick(entry, ['id', 'name', 'url', 'createdAt']), tracked: !!entry.tracked }
  })
  const track = Object.create(null)
  for (const [id, value] of Object.entries(raw.track)) {
    check(validId(id) && object(value) && (!value.itv || object(value.itv)))
    const st = pick(value, ['offer', 'assessLink', 'assessDeadline'])
    for (const key of ['applied', 'assess', '_imported']) {
      if (typeof value[key] === 'boolean') st[key] = value[key]
    }
    if (value.assessLinks) {
      check(strings(value.assessLinks))
      st.assessLinks = value.assessLinks
    }
    if (value.assessList) {
      check(Array.isArray(value.assessList))
      const seen = new Set()
      const reserved = new Set(value.assessList.map(item => item?.id))
      st.assessList = value.assessList.map((item, index) => {
        check(object(item) && strings(item.links || []))
        let key = item.id
        if (!validId(key) || seen.has(key)) {
          key = 'a_import_' + index
          while (reserved.has(key) || seen.has(key)) key += '_'
        }
        seen.add(key)
        return { ...pick(item, ['deadline', 'createdAt']), id: key, done: !!item.done, links: item.links || [] }
      })
    }
    st.itv = {}
    for (const [stage, item] of Object.entries(value.itv || {})) {
      check(/^[1-6]$/.test(stage) && object(item))
      st.itv[stage] = pick(item, ['link', 'time', 'note'])
      if (typeof item.done === 'boolean') st.itv[stage].done = item.done
    }
    track[id] = st
  }
  return { track: M.compactTrack(track, entries), entries, hided: [...new Set(raw.hided)] }
}

function parse(text) {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ''))
    check(object(raw))
    if (!Object.prototype.hasOwnProperty.call(raw, keys.track)) return normalize(raw)
    const values = {}
    for (const key of Object.keys(keys)) {
      const item = raw[keys[key]]
      values[key] = item == null ? [] : typeof item === 'string' ? JSON.parse(item) : item
    }
    return normalize(values)
  } catch (_) {
    throw Error('请选择秋招日报导出的 JSON 文件或网页版的 data.json')
  }
}

function serialize(progress) {
  const p = normalize(progress)
  const result = { _ts: Date.now() }
  for (const key of Object.keys(keys)) result[keys[key]] = JSON.stringify(p[key])
  return JSON.stringify(result)
}
module.exports = { normalize, parse, serialize }
