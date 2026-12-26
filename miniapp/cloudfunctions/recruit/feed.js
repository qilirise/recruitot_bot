'use strict'

const https = require('https')
const { createHash, randomBytes } = require('crypto')
const { gzipSync, gunzipSync } = require('zlib')
const { TextDecoder } = require('util')
const project = require('./public')

const ROOT = 'https://qilirise.github.io/recruitot_bot/'
const SOURCES = [
  ['data', 'data.js', 'QIUZHAO_DATA'],
  ['secondary', 'data_source2.js', 'SOURCE2_DATA'],
  ['salary', 'offershow_data.js', 'OFFERSHOW_DATA']
]
const HALF_HOUR = 30 * 60 * 1000
const CHUNK = 256 * 1024
const MAX_PARTS = 16
const ref = (db, key) => db.collection('recruit_feed').doc(key)
const invalid = () => { throw Error('Invalid feed') }

const MAX_SOURCE = 8 * 1024 * 1024

function download(file) {
  return new Promise((resolve, reject) => {
    const req = https.get(ROOT + file, { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      res.on('error', reject)
      const encoding = (res.headers['content-encoding'] || 'identity').trim().toLowerCase()
      if (res.statusCode !== 200 || !['gzip', 'identity'].includes(encoding)) {
        return res.destroy(Error('Source unavailable'))
      }
      const chunks = []
      let size = 0
      res.on('data', bytes => {
        size += bytes.length
        if (size > MAX_SOURCE) res.destroy(Error('Source too large'))
        else chunks.push(bytes)
      })
      res.on('end', () => {
        try {
          // 传输体与解压结果分别限长，避免异常压缩包耗尽云函数内存。
          const body = Buffer.concat(chunks)
          resolve(encoding === 'gzip' ? gunzipSync(body, { maxOutputLength: MAX_SOURCE }) : body)
        } catch (err) { reject(err) }
      })
    })
    // 体验环境单次执行 3 秒，预留解析与写入缓存的时间。计时覆盖连接和响应体。
    const timeout = setTimeout(() => req.destroy(Error('Timeout')), 1900)
    req.on('close', () => clearTimeout(timeout))
    req.on('error', reject)
  })
}

// 只接受仓库生成的固定赋值语句。其余文字一律交给 JSON.parse 严格校验，不执行脚本。
function parse(file, name) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(file).trim()
  const prefix = 'window.' + name + ' = '
  if (!text.startsWith(prefix) || !text.endsWith(';')) invalid()
  const data = JSON.parse(text.slice(prefix.length, -1), (k, v) => {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') invalid()
    return v
  })
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(data.generatedAt)) invalid()
  return data
}

function validRows(rows) {
  return Array.isArray(rows) && rows.length && rows.every(r => r && typeof r === 'object' && !Array.isArray(r))
}

async function build(fetchFile = download) {
  const values = await Promise.all(SOURCES.map(async ([key, file, name]) =>
    [key, parse(await fetchFile(file), name)]))
  const result = Object.fromEntries(values)
  const { data, secondary, salary } = result
  if (!validRows(data.tabs) || !data.tabs[0].records?.length ||
      !data.tabs.every(t => Array.isArray(t.records) && t.records.every(r =>
        typeof r?.id === 'string' && r.id && r.v && typeof r.v === 'object' && !Array.isArray(r.v))) ||
      !data.tabs[0].records.some(r => r.v.公司名称) ||
      !validRows(secondary.records) || !secondary.records.some(r => r.公司名称) ||
      !validRows(salary.list) || !salary.list.some(r => r.company) ||
      !validRows(salary.jobs) || !salary.jobs.some(r => r.topic_title)) invalid()
  const stamp = values.map(([, value]) => value.generatedAt)
  const json = JSON.stringify(project(result))
  if (Buffer.byteLength(json) > 16000000) invalid()
  const version = createHash('sha256').update(json).digest('hex')
  return split(stamp, version, gzipSync(json).toString('base64'))
}

function split(stamp, version, encoded) {
  if (!encoded || encoded.length > CHUNK * MAX_PARTS) invalid()
  const chunks = []
  for (let i = 0; i < encoded.length; i += CHUNK) chunks.push(encoded.slice(i, i + CHUNK))
  return { stamp, version, chunks }
}

// 可选的部署快照只在新环境或比云缓存更新时使用。之后仍按需向公开源检查更新。
function bundled(stamp) {
  let seed
  try { seed = require('./seed.json') } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') return null
    throw err
  }
  if (stamp.length && !stamp.some((v, i) => v < seed.stamp[i])) return null
  if (stamp.some((v, i) => v > seed.stamp[i])) return null
  return split(seed.stamp, seed.version, seed.packed)
}

// 同一时间只有一个实例下载。网络请求在事务外执行，失败后原有分片仍完整，1 分钟后允许再试。
async function refresh(db, fetchFile) {
  const ticket = randomBytes(16).toString('hex')
  const lock = await db.runTransaction(async tx => {
    const doc = ref(tx, 'manifest')
    const current = (await doc.get()).data || {}
    if (current.checkedAt + HALF_HOUR > Date.now()) return { manifest: current }
    if (current.retryAt > Date.now()) invalid()
    const { version = '', stamp = [], parts = 0 } = current
    await doc.set({ data: { version, stamp, parts, ticket, retryAt: Date.now() + 60000 } })
    return { ticket, stamp }
  })
  const { manifest } = lock.result || lock
  if (manifest) return manifest

  const seed = !fetchFile && bundled((lock.result || lock).stamp)
  const { stamp, version, chunks } = seed || await build(fetchFile)
  const next = { stamp, version, parts: chunks.length, checkedAt: Date.now() }
  await db.runTransaction(async tx => {
    const doc = ref(tx, 'manifest')
    const current = (await doc.get()).data
    if (current.ticket !== ticket || current.stamp.some((date, i) => date > stamp[i])) invalid()
    if (current.version !== version) {
      for (let i = 0; i < chunks.length; i++) {
        await ref(tx, 'part' + i).set({ data: { version, chunk: chunks[i] } })
      }
    }
    await doc.set({ data: next })
    return next
  })
  return next
}

async function readFeed(db, event, fetchFile) {
  const index = event.index === undefined ? 0 : event.index
  if (!Number.isInteger(index) || index < 0 || index >= MAX_PARTS) invalid()
  let meta = (await ref(db, 'manifest').get()).data
  if (event.index === undefined && (!meta || !(meta.checkedAt + HALF_HOUR > Date.now()))) {
    try {
      if (meta?.retryAt > Date.now()) invalid()
      meta = await refresh(db, fetchFile)
    } catch (err) {
      // 新设备仍可下载上一次成功的完整版本。已有此版本时不能把失败报告为“已是最新”。
      if (!event.allowCached || !meta?.version || event.version === meta.version) throw err
    }
  }
  if (!meta?.version || index >= meta.parts) invalid()
  const { version, parts } = meta
  if (event.index === undefined && event.version === version) return { ok: true, version, unchanged: true }
  if (event.index !== undefined && event.version !== version) invalid()
  const part = (await ref(db, 'part' + index).get()).data
  if (part?.version !== version || !part.chunk) invalid()
  return { ok: true, version, parts, index, chunk: part.chunk }
}

module.exports = { readFeed }
