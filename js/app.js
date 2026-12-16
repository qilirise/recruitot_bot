(() => {
  'use strict';
  const user = Auth.currentUser();
  if (!user) {
    location.replace('login.html');
    return;
  }
  window.CURRENT_USER = user;
  const tracked = document.body.dataset.view === 'tracked';
  createShell(user, tracked);

  const store = createStore(user, render, UI.toast);
  if (!store) return;
  const controls = createProgressControls(store, tracked);
  const table = createTable(store, controls, tracked);
  const home = tracked ? null : createHome(store, user);

  function render(changes, id) {
    const { catalog, track, entries } = store.state;
    if (home) {
      if (!id || changes?.entries) home.openings();
      if (!changes?.hided) home.progress(Recruitment.summarize(catalog, track, entries));
    }
    table.update(changes?.entries ? null : id);
    controls.refresh(id);
  }

  render();
  setupTransfer(store);
  setupCloud(store);
  if (home) setupRefresh(store, home, render, renderSalary);
  if (Cloud.status().bound) {
    Cloud.pull(true).then(result => {
      if (result.ok && result.changed) store.syncLocal();
      if (!result.ok) UI.toast('云同步失败：' + result.msg);
    });
  }
})();
