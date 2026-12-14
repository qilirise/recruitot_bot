function createProgressControls(store) {
  'use strict';
  const { esc, toast, webUrl, anchor, strips, readLinks } = UI;
  const { dateKey, formatTime, stages, assessments, newAssessment, setAssessments, setInterview } = Recruitment;
  const offers = {
    active: ['offered', '', '⏳ 进行中'],
    offered: ['rejected', 'win', '🏆 已Offer'],
    rejected: ['active', 'lose', '❌ 挂了'],
  };

  function assessmentBox(item, index, list) {
    const { links = [], deadline } = item;
    const urgent = !item.done && deadline && deadline < dateKey();
    const soon = !item.done && deadline && !urgent && deadline <= dateKey(new Date(), 3);
    return `<div class="assess-box">
      ${list.length > 1 ? `<small>第 ${index + 1} 次 ${item.done ? '✅' : ''}</small>` : ''}
      ${links.map((url, i) => anchor(url, '🔗 测评链接' + (links.length > 1 ? i + 1 : ''), 'assess-link')).join('')}
      ${deadline ? `<span class="assess-dl ${urgent ? 'urgent' : soon ? 'soon' : ''}">⏰ 截止：${esc(deadline)}${urgent ? '（已过期）' : soon ? '（即将到期）' : ''}</span>` : ''}
    </div>`;
  }

  function render(st) {
    const [, css, label] = offers[st.offer] || offers.active;
    const chips = stages.slice(0, 4).map((name, i) => {
      const item = st.itv[i + 1];
      const cls = item?.done ? 'done' : item?.time ? 'on' : '';
      return `<button class="itv-chip ${cls}" data-action="editInterview" data-stage="${i + 1}">${item?.done ? '✅ ' : ''}${name}${cls === 'on' ? ' ✓' : ''}</button>`;
    });
    const rounds = stages.map((name, i) => {
      const item = st.itv[i + 1];
      if (!item?.time) return '';
      return `<div class="itv-time show" data-action="toggleInterview" data-stage="${i + 1}" title="点击标记或取消完成">
        ${item.done ? '✅' : '📅'} ${name}：${formatTime(item.time)}
        ${anchor(item.link, '🔗 链接')} ${esc(item.note)}
      </div>`;
    });
    return `<div class="track">
      <div class="tk"><span class="tk-label">投递</span>
        <button class="tk-btn ${st.applied ? 'on-green' : ''}" data-action="apply">${st.applied ? '✅ 已投递' : '⬜ 未投递'}</button>
      </div>
      <div class="tk" style="align-items:flex-start"><span class="tk-label">测评</span><div>
        <button class="tk-btn ${st.assess ? 'on-amber' : ''}" data-action="assess">${st.assess ? '📝 已测评' : '⬜ 未测评'}</button>
        <button class="mini-btn" data-action="editAssessment">🔗 测评链接</button>
        ${assessments(st).map(assessmentBox).join('')}
        <div class="assess-edit"></div>
      </div></div>
      <div class="tk" style="align-items:flex-start"><span class="tk-label">面试</span><div>
        <div class="itv-row">${chips.join('')}</div>
        <div class="itv-edit"></div>${rounds.join('')}
      </div></div>
      <div class="tk"><span class="tk-label">Offer</span>
        <button class="offer-btn ${css}" data-action="offer">${label}</button>
      </div>
    </div>`;
  }

  function save(id, next, message) {
    if (store.save(id, next)) toast(message);
  }

  function editor(box, html, submit, clear) {
    box.innerHTML = html + `<div class="btns">
      <button class="save">保存</button><button class="clear">清除</button><button class="cancel">收起</button>
    </div>`;
    box.querySelector('.save').onclick = submit;
    box.querySelector('.clear').onclick = clear;
    box.querySelector('.cancel').onclick = () => box.classList.remove('show');
    box.classList.add('show');
    box.scrollIntoView({ block: 'nearest' });
  }

  function editAssessment(id, st, box) {
    const list = assessments(st);
    if (!list.length) list.push({ ...newAssessment([], ''), done: !!st.assess });
    const fields = list.map((item, index) => `<fieldset>
      ${list.length > 1 ? `<legend>第 ${index + 1} 次测评</legend>` : ''}
      <div class="strip-wrap">${strips(item.links)}</div>
      <input type="date" value="${esc(item.deadline)}">
    </fieldset>`);
    editor(box, fields.join(''), () => {
      const items = [];
      for (const field of box.querySelectorAll('fieldset')) {
        const links = readLinks(field);
        if (!links) return;
        const deadline = field.querySelector('[type=date]').value;
        const item = list[items.length];
        items.push({ ...item, links, deadline });
      }
      save(id, setAssessments(st, items.filter(item => item.links.length || item.deadline)), '测评信息已保存');
    }, () => {
      if (list.length > 1 && !confirm('确定清空该公司的全部测评？')) return;
      save(id, setAssessments(st, []), '已清空测评信息');
    });
  }

  function editInterview(id, st, box, stage) {
    const current = st.itv[stage] || {};
    const inputs = `<input type="datetime-local" value="${formatTime(current.time).replace(' ', 'T')}">
      <input type="url" value="${esc(current.link)}" placeholder="面试链接（可选）">
      <input type="text" value="${esc(current.note)}" placeholder="备注（可选）" maxlength="60">`;
    const clear = () => save(id, setInterview(st, stage, null), '已清除该轮面试');
    editor(box, inputs, () => {
      const [date, url, notes] = box.querySelectorAll('input');
      const link = url.value.trim();
      const note = notes.value.trim();
      if (link && !webUrl(link)) return toast('请填写有效的面试链接');
      if (!date.value && !link && !note) return clear();
      const time = date.value ? new Date(date.value).getTime() : '';
      const item = { ...current, time, link, note, done: !!time && !!current.done };
      save(id, setInterview(st, stage, item), '面试安排已保存');
    }, clear);
  }

  function toggleApplied(id) {
    const st = store.get(id);
    save(id, { ...st, applied: !st.applied }, st.applied ? '已取消投递' : '已标记投递');
  }

  UI.el('tableBody').addEventListener('click', event => {
    if (event.target.closest('a')) return;
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const row = button.closest('tr');
    const id = row.dataset.rid;
    const st = store.get(id);
    const stage = button.dataset.stage;
    switch (button.dataset.action) {
      case 'apply': return toggleApplied(id);
      case 'assess': {
        const list = assessments(st).map(item => ({ ...item, done: !st.assess }));
        const next = list.length ? setAssessments(st, list) : { ...st, assess: !st.assess };
        return save(id, next, next.assess ? '已标记测评' : '已取消测评');
      }
      case 'offer': {
        const [offer] = offers[st.offer] || offers.active;
        return save(id, { ...st, offer }, offers[offer][2]);
      }
      case 'editAssessment': return editAssessment(id, st, row.querySelector('.assess-edit'));
      case 'editInterview': return editInterview(id, st, row.querySelector('.itv-edit'), stage);
      case 'toggleInterview': {
        const item = st.itv[stage];
        const next = setInterview(st, stage, { ...item, done: !item.done });
        return save(id, next, item.done ? '已取消完成' : '该轮面试已完成');
      }
    }
  });

  return { render, toggleApplied };
}
