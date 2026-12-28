const store = require('../../lib/store')
const listPage = require('../../lib/list')
store.page(listPage(store, false))
