'use strict'

const cloud = require('wx-server-sdk')
const { createService } = require('./service')

// 部分运行时只注入 TCB_ENV。目标环境只取自云函数运行时，不接受请求指定。
cloud.init({ env: process.env.TCB_ENV || cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// PG Document 的单文档 GET 在缺失时返回 404，SDK 5 可能将其包装为通用系统错误。
// 用单元素 $in 走集合查询，仅将成功返回的空列表当作无记录。事务中使用同一事务句柄。
function document(collection, id) {
  let missing = false
  return {
    async get() {
      const { data } = await collection.where({ _id: db.command.in([id]) }).limit(1).get()
      if (!Array.isArray(data) || (data.length && data[0]?._id !== id)) throw Error('Invalid document')
      missing = data.length === 0
      return { data: missing ? null : data[0] }
    },
    async set(options, expectedRevision) {
      // 两个设备同时首次保存时，由唯一 _id 阻止后提交的事务覆盖前者。
      if (missing) return collection.add({ data: { ...options.data, _id: id } })
      if (expectedRevision !== undefined) {
        // PG 默认隔离级别允许两个事务读到同一版本。必须在写入语句中再次核对版本。
        const data = { ...options.data }
        if (!data.exists) data.snapshot = db.command.remove()
        const { stats } = await collection.where({ _id: id, revision: expectedRevision }).update({ data })
        if (stats.updated !== 1) throw Error('Revision conflict')
        return
      }
      return collection.doc(id).set(options)
    }
  }
}

function documents(scope) {
  return { collection: name => ({ doc: id => document(scope.collection(name), id) }) }
}

const service = createService({
  ...documents(db),
  runTransaction: callback => db.runTransaction(tx => callback(documents(tx)))
})

// 仅开放关联微信小程序调用。每次调用重新获取平台身份，不缓存上一次请求的上下文。
exports.main = async event => service(event, cloud.getWXContext())
