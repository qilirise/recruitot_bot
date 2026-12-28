// 按设备本地日期计算，避免跨年时与今日新增、日程筛选使用不同的年份。
function calendar(now) {
  const year = now.getFullYear()
  const day = year + ' 年 ' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日'
  return {
    stamp: day + ' · 星期' + '日一二三四五六'[now.getDay()],
    cohort: String(year + 1).slice(-2)
  }
}

module.exports = calendar
