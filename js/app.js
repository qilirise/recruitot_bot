(() => {
  'use strict';
  const user = Auth.currentUser();
  if (!user) {
    location.replace('login.html');
    return;
  }
  window.CURRENT_USER = user;
  const { el, text, toast } = UI;
  text('userBadge', '👤 ' + user.username);
  el('doLogout').onclick = () => {
    if (Auth.logout()) location.replace('login.html');
    else toast('退出失败，请检查浏览器存储权限');
  };

  const tracked = !!el('filterStage');
  const store = createStore(user, render, toast);
  if (!store) return;
  const controls = createProgressControls(store);
  const table = createTable(store, controls, tracked);
  const home = tracked ? null : createHome(store, controls);

  function render(changes, id) {
    if (changes?.hided) return home.renderOpenings();
    const { catalog, track, entries } = store.state;
    const stats = Recruitment.summarize(catalog, track, entries);
    text(tracked ? 'stTotal' : 'stApplied', stats.applied);
    text('stAssess', stats.assessed);
    text('stItv', stats.interviews.length);
    text('stOffer', stats.offered);
    text('stLose', tracked ? stats.rejected : `挂了 ${stats.rejected} 家`);
    if (tracked) {
      const extra = window.SOURCE2_DATA?.records?.length;
      text('countBadge', `🏢 已投递：${stats.applied} 家` + (extra ? ` · 总表 ${extra} 家` : ''));
    } else {
      home.renderProgress(stats, id);
    }
    table.update(changes?.entries ? null : id);
  }

  render();
  if (tracked) {
    el('refreshPage').onclick = () => location.reload();
  } else {
    setupCloud(store);
    setupRefresh(store, home, render, setupOfferShow());
  }
  if (Cloud.status().bound) {
    Cloud.pull(true).then(result => {
      if (result.ok && result.changed) store.syncLocal();
      if (!result.ok) toast('云同步失败：' + result.msg);
    });
  }
})();
