// 小程序只分发界面会使用的业务字段，离线包和云更新共用此转换。
const position = [
  '更新日期', '公司名称', '招聘岗位', '工作地点', '招聘截止日期', '截止日期', '行业', '批次',
  '官方公告', '投递链接', '投递链接or推文', '投递方式', '内推码', '备注', '企业性质', '招聘对象', '网申状态'
]
const compensation = ['id', 'company', 'position', 'salary', 'city', 'remark', 'hangye', 'xueli', 'salarytype']
const work = ['topic_id', 'topic_title', 'topic_content', 'like_count', 'dislike_count', 'topic_view_count']

function pick(row, fields) {
  const out = {}
  for (const key of fields) {
    const value = row[key]
    if (typeof value === 'string' || typeof value === 'number') out[key] = value
    if (Array.isArray(value)) {
      out[key] = value.filter(link => link && typeof link.url === 'string')
        .map(link => ({ url: link.url, text: typeof link.text === 'string' ? link.text : '' }))
    }
  }
  return out
}

function project({ data, secondary, salary }) {
  return {
    data: { generatedAt: data.generatedAt, tabs: data.tabs.map(({ tab, records }) => ({
      tab, records: records.map(({ id, v }) => ({ id, v: pick(v, position) }))
    })) },
    secondary: { generatedAt: secondary.generatedAt, records: secondary.records.map(row => pick(row, position)) },
    salary: {
      generatedAt: salary.generatedAt, list: salary.list.map(row => pick(row, compensation)),
      jobs: salary.jobs.map(row => pick(row, work))
    }
  }
}

module.exports = project
