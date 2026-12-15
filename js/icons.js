// 全站共用的线性图标。不依赖在线字体或第三方脚本。
const Icons = (() => {
  const paths = {
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    case: 'M5 6h14q2 0 2 2v11q0 2-2 2H5q-2 0-2-2V8q0-2 2-2ZM9 6V3h6v3M3 11q9 4 18 0M12 12v3',
    chart: 'M4 3v17h17M8 15v-4m5 4V5m5 10V9',
    cloud: 'M6.5 18a4.7 4.7 0 1 1 .1-9.4A6 6 0 0 1 18.3 10a4.1 4.1 0 0 1-.5 8H17M12 21V11m-3 3 3-3 3 3',
    calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 10h18M8 14h.2m3.8 0h.2m3.8 0h.2M8 17h.2m3.8 0h.2',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
    bell: 'M4 17q2-3 2-7a6 6 0 0 1 12 0q0 4 2 7ZM10 20q2 2 4 0M12 4V2',
    pin: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Zm-4.5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
    refresh: 'M20 9a8.4 8.4 0 0 0-15-2l-2 3m0-6v6h6M4 15a8.4 8.4 0 0 0 15 2l2-3m0 6v-6h-6',
    down: 'm6 9 6 6 6-6', right: 'm9 6 6 6-6 6', arrowUpRight: 'M5 19 19 5M6 5h13v13',
    arrow: 'M4 12h16m-7-7 7 7-7 7', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M6 18 18 6',
    search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM16 16l5 5',
    filter: 'M3 7h10m4 0h4M3 17h4m4 0h10M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-4-4 4 4-4 4',
    user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4.5 21v-1a7.5 5 0 0 1 15 0v1',
    lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM12 14v3',
    eye: 'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    hidden: 'M3 3l18 18M9 5.7a11 11 0 0 1 13 6.3l-3 4M6 7Q3 9 2 12q6 10 15 6m-7-8a3 3 0 0 0 4 4',
    shield: 'm12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5ZM9 12l2 2 4-5',
    send: 'M3 10 21 3l-7 18-3-8zM11 13 21 3',
    note: 'M7 3h10l3 3v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5q0-2 3-2ZM8 8h5m-5 4h8m-8 4h5',
    check: 'm4 12 5 5L20 6', checked: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 0 3 3 5-6',
    message: 'M21 11a8.9 8.9 0 0 1-9 9q-2 0-4-1l-5 2 1.5-5A9 9 0 1 1 21 11ZM8 11h.1m3.9 0h.1m3.9 0h.1',
    trophy: 'M7 4h10v5a5 6 0 0 1-10 0ZM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 3v5m-4 0h8',
    more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
    help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2.5Q12 13 12 14m0 3h.1',
    book: 'M4 19V6a3 3 0 0 1 3-3h12v18H6a2 2 0 0 1 0-4h13M8 7h7m-7 4h5',
  };
  function icon(name) {
    return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === 'more' ? 3.3 : 1.75}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
  }
  document.querySelectorAll('[data-icon]').forEach(node => node.outerHTML = icon(node.dataset.icon));
  return { icon };
})();
