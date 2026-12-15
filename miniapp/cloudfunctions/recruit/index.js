'use strict'

const cloud = require('wx-server-sdk')
const { createService } = require('./service')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
// 缺少文档时得到 null，网络错误与权限错误仍抛出，不能把读取失败当成新用户。
const service = createService(cloud.database({ throwOnNotFound: false }))

exports.main = async event => service(event, cloud.getWXContext())
