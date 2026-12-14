const UI = (() => {
  'use strict';
  const el = id => document.getElementById(id);
  const text = (id, value) => { el(id).textContent = value; };
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);

  function webUrl(value) {
    if (!/^https?:\/\//i.test(value)) return '';
    try {
      return new URL(value).href;
    } catch {
      return '';
    }
  }

  function anchor(url, label, css = '') {
    const href = webUrl(url);
    return href ? `<a href="${esc(href)}" target="_blank" rel="noopener" class="${css}">${esc(label)}</a>` : '';
  }

  let timer;
  function toast(message) {
    text('toast', message);
    el('toast').classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => el('toast').classList.remove('show'), 2600);
  }

  function modal(id, open) {
    el(id).classList.toggle('show', open);
    if (!open && id === 'cloudModal') el('cloudTokenInput').value = '';
  }

  function strip(value) {
    return `<div class="strip-row">
      <input type="url" class="strip-input" value="${esc(value)}" placeholder="测评链接（https://…）">
      <button class="strip-add" title="添加一条链接">＋</button>
      <button class="strip-del" title="删除这一条">×</button>
    </div>`;
  }

  function strips(links = []) {
    return (links.length ? links : ['']).map(strip).join('');
  }

  function readLinks(container) {
    const links = [...container.querySelectorAll('.strip-input')].map(input => input.value.trim()).filter(Boolean);
    if (links.some(link => !webUrl(link))) {
      toast('请填写有效的 http 或 https 测评链接。');
      return null;
    }
    return links;
  }

  // 根据点击位置删除，避免删除中间一项后原数组下标失效。
  document.addEventListener('click', event => {
    const button = event.target;
    if (button.matches('.modal-mask')) modal(button.id, false);
    if (button.dataset.close) modal(button.dataset.close, false);
    const wrap = button.closest('.strip-wrap');
    if (!wrap) return;
    if (button.matches('.strip-add')) {
      if (wrap.childElementCount >= 5) return toast('最多添加 5 个测评链接');
      wrap.insertAdjacentHTML('beforeend', strip(''));
      wrap.lastElementChild.querySelector('input').focus();
    } else if (button.matches('.strip-del')) {
      if (wrap.childElementCount === 1) return toast('至少保留一条');
      button.closest('.strip-row').remove();
    }
  });

  return { el, text, esc, webUrl, anchor, toast, modal, strips, readLinks };
})();
