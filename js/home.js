function createHome(store, user) {
  'use strict';
  const { text } = UI;
  const { dateKey, filterRows } = Recruitment;
  const reminders = createReminders(store);

  function openings() {
    const { catalog, track, hided } = store.state;
    const hidden = new Set(hided);
    const today = dateKey();
    const recent = filterRows(catalog.daily, track, { date: '7d' }, today).filter(row => !hidden.has(row.id));
    text('stNew', recent.filter(row => row.v.更新日期 === today).length);
    text('stNew7', recent.length);
  }

  function progress(stats) {
    text('stApplied', stats.applied);
    text('stAssess', stats.assessed);
    text('stItv', stats.interviewing);
    text('stOffer', stats.offered);
    reminders.render(stats);
  }

  function stamp() {
    const now = new Date();
    const hour = now.getHours();
    const greeting = hour < 6 ? '夜深了' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    text('greeting', greeting + '，' + user.username);
    text('todayBadge', now.toLocaleDateString('zh-CN', { dateStyle: 'full' }).replace('星期', '  星期'));
    const updated = window.QIUZHAO_DATA?.generatedAt;
    text('dataTime', updated ? '更新于 ' + updated.slice(5, 16) : '数据未加载，请刷新');
  }

  return { openings, progress, stamp };
}
