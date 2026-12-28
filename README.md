# 27 届秋招日报

另有[微信原生小程序](miniapp/README.md)，支持招聘搜索、投递与日程管理、薪资参考和网页版备份导入。开发者工具可直接导入 `miniapp`，云开发按需启用。

[线上页面](https://qilirise.github.io/recruitot_bot/)由 GitHub Pages 托管。仓库内含一份可直接使用的数据快照。网页使用普通 HTML、CSS 和 JavaScript，无需构建。抓取和本地服务使用 Python 标准库。

## 本地运行

建议使用 Python 3.12。运行以下命令后打开 [本地首页](http://127.0.0.1:8000/)。

```sh
python server.py 8000
```

服务同时监听局域网地址，请在可信网络中启动。Windows 也可运行「局域网分享.bat」。本地网页和线上页面属于不同来源，浏览器不会在两者之间共享登录状态或投递记录。

## 页面与数据

| 入口 | 职责 |
| --- | --- |
| `index.html` | 招聘看板、投递概览、测评和面试日程 |
| `index.html#salary` | 薪资分享和 WLB / 955，各自保留搜索词，按需展示 12 条 |
| `tracked.html` | 搜索个人投递记录、按进度筛选、新增投递 |
| `js/model.js` | 建立记录索引、聚合进度、筛选、兼容旧测评格式 |
| `js/store.js`、`auth.js`、`cloud.js` | 账号隔离、保存、同源标签页更新、可选的 Gist 同步 |
| `js/shell.js`、`js/ui.js`、`js/icons.js` | 导航、对话框、图标、链接与表单 |
| `js/table.js`、`js/progress.js` | 两页共用的筛选、分页与公司详情 |
| `js/home.js`、`js/reminders.js` | 招聘概览、按时间排序的日程及编辑操作 |
| `js/services.js`、`js/salary.js` | 云同步控件、定时刷新、薪资参考 |
| `js/app.js` | 登录检查与页面初始化 |

同名公司可能有多个招聘批次。主表、内推表按原记录 ID 保留，总表按公司名补充，已追踪的总表记录保留原 `s2_` 标识。

- 看板默认列出主表与自定义记录。输入关键词可搜索全库，也可以按个人投递进度筛选。近期筛选只看主表，避免总表的推断日期干扰新增统计。近 7 天包含今天及前 6 个自然日。
- 点击公司名查看岗位、官方链接、内推码和各轮进度。隐藏只影响看板，可在筛选栏下恢复。选择「我的投递」可新增公司，投递链接可选。账户菜单提供简历编辑入口。
- 「我的投递」默认只列出已标记投递的记录。选择已测评、面试中或录用结果时，按该进度独立筛选，保留已添加日程但尚未标记投递的记录。概览的面试数按招聘记录去重，日程逐场列出，同日测评排在面试之后。

进度默认保存在浏览器 localStorage。登录用于区分本机档案，请勿使用重要密码。清除浏览器数据前请自行备份。可在不同设备上使用相同的本地用户名并绑定同一 GitHub 账号。令牌保存在本浏览器，非公开 Gist 的内容可被知道链接的人读取。

自动拉取只补充缺失的存储项。检测到设备间版本冲突时暂停上传，手动拉取会覆盖本地对应项。同步以快照为单位，不能对多台设备同时编辑的记录逐项合并。

### 将网页版记录迁入微信小程序

用原来的浏览器和网址登录网页版，在右上角账户菜单选择「迁移到微信 → 下载 JSON」。下载只读取当前网页账户的求职记录，无需绑定 GitHub。文件包含私人链接和备注，请只发到自己的微信文件传输助手。用微信登录小程序，选择「我的 → 导入网页版记录」，核对内容后确认迁入。该操作会保留网页原件，后续修改不会在两端自动同步。

## 更新数据

```sh
python fetch_data.py --skip-deepseek
python fetch_offershow.py
```

- `fetch_data.py` 读取腾讯文档主表和内推表，生成 `data.js` 与 `秋招日报.md`，并调用 `fetch_sheet2.py` 更新 `data_source2.js`。普通表格使用文本特征推断列，部分投递链接和日期可能为空。
- `fetch_offershow.py` 单独更新 `offershow_data.js`。抓取失败时保留该来源已有的文件。`fetch_common.py` 统一北京时间、同目录原子替换及内容比较。`generatedAt` 表示内容上次变化时间。日期跨天时即使没有新记录也会更新日报。
- 试抓时可将环境变量 `QIUZHAO_OUT_DIR` 指向临时目录。Windows「更新数据.bat」会在当前分支为 `main` 且未指定输出目录时尝试提交并推送生成文件。只想本地预览时可直接使用上面的 Python 命令。
- GitHub Actions 按每 30 分钟的计划运行，也支持手动运行和 `main` 上的代码更新。自动提交限定在四个数据脚本及日报。网页每 30 分钟重新检查已发布的招聘、总表和 OfferShow 数据。
- 网页已移除 DeepSeek 用量入口。可选的余额脚本会生成**公开可读**的 `deepseek_usage.js`，默认关闭。只有确认要公开余额时才配置 `DEEPSEEK_ENABLED=1` 和 `DEEPSEEK_API_KEY`，可选 `DEEPSEEK_TOTAL_AMOUNT`。线上使用 GitHub Actions Secrets。本地 `deepseek_config.json` 不提交。

## 验证

在仓库根目录使用 Python 3.12 和 Node.js 22 或更高版本运行离线测试。

```sh
python -m unittest discover -s tests
node --test tests/*.test.js
```

另有可选浏览器测试，在安装 Playwright 与 Chromium 的环境运行 `node tests/browser.cjs`。可用 `BROWSER_CHANNEL=chrome` 指定已安装的 Chrome，通过 `PYTHON` 指定解释器。测试会临时启动回环地址服务，使用独立浏览器上下文及仓库快照，拦截外部请求。
