// 与招聘日期筛选使用同一个本地日历。页面跨年保持打开时，页眉和页脚一起更新。
(() => {
  'use strict';
  let timer;
  function refresh() {
    const now = new Date();
    const cohort = String(now.getFullYear() + 1).slice(-2) + ' 届';
    document.querySelectorAll('[data-cohort]').forEach(el => { el.textContent = cohort; });
    const today = document.getElementById('todayBadge');
    if (today) today.textContent = now.toLocaleDateString('zh-CN', { dateStyle: 'full' }).replace('星期', '  星期');

    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    clearTimeout(timer);
    timer = setTimeout(refresh, midnight - now);
  }
  refresh();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
