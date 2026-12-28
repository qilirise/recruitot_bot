function createShell(user, tracked) {
  'use strict';
  const { el, esc, icon, toast } = UI;
  const board = tracked ? 'index.html' : '';
  document.querySelector('.topbar').innerHTML = `<div class="wrap">
    <a class="brand" href="${board}#board"><img src="assets/mark.svg" alt="">秋招日报<span data-cohort></span></a>
    <nav aria-label="主导航">
      <a id="navHome" href="${board}#board">${icon('grid')}招聘看板</a>
      <a id="navTracked" href="tracked.html">${icon('case')}我的投递</a>
      <a id="navSalary" href="${board}#salary">${icon('chart')}薪资参考</a>
    </nav>
    <div class="account">
      <button id="openCloudModal" aria-label="云同步">${icon('cloud')}<span>云同步</span></button>
      <details id="accountMenu">
        <summary aria-label="账户菜单">
          <b class="avatar">${esc([...user.username][0])}</b>
          <span id="userBadge">${esc(user.username)}</span>${icon('down')}
        </summary>
        <div class="menu">
          <a href="https://rxresu.me/dashboard/resumes" target="_blank" rel="noopener">${icon('note')}编辑简历${icon('arrowUpRight')}</a>
          <button id="openTransfer">${icon('send')}迁移到微信</button>
          <button id="doLogout">${icon('logout')}退出登录</button>
        </div>
      </details>
    </div>
  </div>`;

  function dialog(id, title, content) {
    return `<dialog id="${id}" aria-labelledby="${id}Title">
      <div class="dialog-title"><h2 id="${id}Title">${title}</h2>
        <button data-close="${id}" aria-label="关闭">${icon('close')}</button>
      </div>${content}
    </dialog>`;
  }
  document.body.insertAdjacentHTML('beforeend',
    dialog('detail', '招聘详情', '<div id="detailBody"></div>') +
    dialog('entryModal', '新增投递', `<div class="fields">
      <label>公司名称<input id="entryName" placeholder="输入公司名称" maxlength="120"></label>
      <label>投递链接<input type="url" id="entryUrl" placeholder="选填，如 https://example.com"></label>
    </div>
    <div class="btns"><button class="secondary" data-close="entryModal">取消</button>
      <button class="primary" id="saveEntry">保存投递</button></div>`) +
    dialog('transferModal', '迁移到微信小程序', `<div class="fields">
      <p>下载当前网页账户「${esc(user.username)}」的投递、测评、面试和隐藏记录。网页原件会保留。</p>
      <p>文件含私人链接和备注，请只发送给自己的微信文件传输助手。</p>
      <p>用微信登录小程序，在「我的 → 导入网页版记录」中选择该文件，核对后确认迁入。</p>
    </div>
    <div class="btns"><button class="secondary" data-close="transferModal">取消</button>
      <button class="primary" id="downloadTransfer">下载 JSON</button></div>`) +
    dialog('cloudModal', '云同步', `<div class="fields">
      <div id="cloudStatus"></div>
      <p>将投递、日程和隐藏记录同步至非公开 GitHub Gist。知道链接的人可以查看内容。</p>
      <label>GitHub 个人访问令牌<input id="cloudTokenInput" type="password" autocomplete="off" placeholder="仅需 gist 权限"></label>
      <p>令牌保存在本机浏览器，请在个人设备上使用。</p>
    </div>
    <div class="btns"><button id="cloudUnbind" class="danger">解除绑定</button>
      <button class="secondary" id="cloudPullNow">拉取云端</button>
      <button class="primary" id="cloudBind">绑定并同步</button></div>`) +
    '<div id="toast" role="status"></div>');

  const menu = el('accountMenu');
  document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.open = false; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  el('doLogout').onclick = () => {
    if (Auth.logout()) location.replace('login.html');
    else toast('退出失败，请检查浏览器存储权限');
  };

  function navigate() {
    const salary = location.hash === '#salary' && !tracked;
    const current = tracked ? 'navTracked' : salary ? 'navSalary' : 'navHome';
    document.querySelector('nav [aria-current]')?.removeAttribute('aria-current');
    el(current).setAttribute('aria-current', 'page');
    document.title = el(current).textContent + ' · 秋招日报';
    if (tracked) return;
    el('boardView').hidden = salary;
    el('salaryView').hidden = !salary;
    if (salary) renderSalary();
  }
  navigate();
  window.addEventListener('hashchange', navigate);
}
