// Windows: point WX_COMPILER_DIR at the WeChat DevTools wcc-exec directory.
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', 'miniapp', 'miniprogram'))
const bin = process.env.WX_COMPILER_DIR
if (!bin) throw Error('请设置 WX_COMPILER_DIR，指向微信开发者工具的 wcc-exec 目录')
const app = require(path.join(root, 'app.json'))
const pages = app.pages.map(p => './' + p)
const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(v => v.isFile()).map(v => './' + path.relative(root, path.join(v.parentPath, v.name)).split(path.sep).join('/'))
for (const item of files) {
  const file = path.join(root, item)
  if (item.endsWith('.json')) JSON.parse(fs.readFileSync(file, 'utf8'))
  if (item.endsWith('.js')) new vm.Script(fs.readFileSync(file, 'utf8'), { filename: item })
}
const wxss = ['./app.wxss', ...pages.map(p => p + '.wxss')]
const styles = files.filter(p => p.endsWith('.wxss') && !wxss.includes(p))
const opts = { cwd: root, encoding: 'utf8', maxBuffer: 8000000 }
const views = execFileSync(path.join(bin, 'wcc.exe'), files.filter(p => p.endsWith('.wxml')), opts)
const theme = execFileSync(path.join(bin, 'wcsc.exe'), ['-pc', String(wxss.length), ...wxss, ...styles], opts)
assert(views.includes('$gwx') && theme.includes('setCssToHead'))
const ctx = { window: { __webview_engine_version__: 0.02 }, console: { log: e => { throw Error(String(e)) } } }
vm.runInNewContext(views, ctx)
const kv = new Map()
global.wx = {
  removeStorageSync: k => kv.delete(k), getStorageSync: k => kv.get(k), setStorageSync: (k, v) => kv.set(k, v),
  base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(text, 'base64')).buffer,
  showToast() {}, setNavigationBarTitle() {}
}
let page
global.Page = spec => {
  page = { ...spec, setData(change) { Object.assign(this.data, change) } }
}
const store = require(path.join(root, 'lib/store'))
async function render() {
  store.init()
  assert.equal(app.pages[0], 'pages/login/index')
  let id
  const result = {}
  for (const p of pages) {
    page = null
    require(path.join(root, p))
    if (page.onLoad) page.onLoad(p === './pages/detail/index' ? { id: encodeURIComponent(id) } : {})
    if (page.onShow) page.onShow()
    const tree = ctx.$gwx(p + '.wxml')(page.data || {})
    assert(tree && tree.children.length > 0, '空页面 ' + p)
    const rendered = JSON.stringify(tree)
    if (p.endsWith('/home/index') || p.endsWith('/tracked/index')) assert(rendered.includes('listing'))
    if (p.endsWith('/agenda/index') || p.endsWith('/detail/index')) assert(rendered.includes('event-type'))
    if (p.endsWith('/profile/index')) assert(rendered.includes('导入网页版记录'))
    if (p.endsWith('/login/index')) {
      assert(rendered.includes('欢迎回来') && rendered.includes('注册账户'))
      page.setData({ register: true, legacy: [{ name: '旧记录' }], cloud: true })
      const signUp = JSON.stringify(ctx.$gwx(p + '.wxml')(page.data))
      assert(signUp.includes('旧档案迁移') && signUp.includes('注册并登录'))
      await store.register('LocalTest', 'sample-test-only')
      id = store.state().catalog.daily[0].id
      store.save(id, { ...store.get(id), applied: true, itv: { 1: { time: Date.now(), done: false } } })
    }
    result[p] = tree
    console.log(p, Buffer.byteLength(JSON.stringify(page.data || {})), 'bytes of initial data')
  }
  console.log('WXML, WXSS and offline initial render passed for', pages.length, 'pages.')
  return result
}

module.exports = render()
if (require.main === module) module.exports.catch(err => {
  console.error(String(err.stack || err).slice(-1000))
  process.exitCode = 1
})
