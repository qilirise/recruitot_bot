function createProgressControls(store, tracked) {
  'use strict';
  const { el, esc, icon, toast, webUrl, anchor, strips, readLinks } = UI;
  const { dateKey, formatTime, stages, assessments, newAssessment, setAssessments, setInterview } = Recruitment;
  const offers = { active: '进行中', offered: '已获 Offer', rejected: '未通过' };
  const detail = el('detail');
  const body = el('detailBody');

  function label(st) {
    if (st.offer === 'offered' || st.offer === 'rejected') return offers[st.offer];
    if (Recruitment.interviewing(st)) return '面试中';
    if (st.assess) return '已测评';
    if (assessments(st).length) return '待测评';
    return '进行中';
  }

  function information({ v, id, links, announcements }) {
    const name = v.公司名称 || id;
    const fields = [
      ['招聘岗位', v.招聘岗位], ['工作地点', v.工作地点], ['行业', v.行业],
      ['招聘批次', v.批次], ['招聘对象', v.招聘对象], ['截止时间', UI.deadline(v.招聘截止日期)],
      ['更新日期', v.更新日期], ['内推码', v.内推码],
    ];
    const urls = new Map();
    function addLinks(list, caption) {
      list.forEach(({ url, text }, i) => {
        const title = text && text.length < 24 && !webUrl(text) ? text : caption + (list.length > 1 ? i + 1 : '');
        if (!urls.has(url)) urls.set(url, anchor(url, title, 'visit'));
      });
    }
    addLinks(links, '去投递');
    addLinks(announcements, '官方公告');
    return `<div class="identity">${UI.monogram(name)}<h2>${esc(name)}</h2></div>
      <dl>${fields.filter(([, value]) => value && value !== '—').map(([key, value]) =>
        `<dt>${key}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      <div class="detail-links">${[...urls.values()].join('')}</div>`;
  }

  function assessmentBox(item, index, list) {
    const { links = [], deadline } = item;
    const urgent = !item.done && deadline && deadline < dateKey();
    return `<div class="assess-box">
      ${list.length > 1 ? `<span>第 ${index + 1} 次${item.done ? ' · 已完成' : ''}</span>` : ''}
      ${links.map((url, i) => anchor(url, '测评链接' + (links.length > 1 ? i + 1 : ''))).join('')}
      ${deadline ? `<span class="${urgent ? 'expired' : ''}">${esc(deadline)} ${urgent ? '已过期' : '截止'}</span>` : ''}
    </div>`;
  }

  function render(st) {
    const chips = stages.map((name, i) => {
      const item = st.itv[i + 1];
      const cls = item?.done ? 'done' : item ? 'on' : '';
      return `<button class="itv-chip ${cls}" data-action="editInterview" data-stage="${i + 1}">${name}${item?.done ? ' ✓' : ''}</button>`;
    });
    const rounds = stages.map((name, i) => {
      const item = st.itv[i + 1];
      if (!item) return '';
      return `<div class="itv-time">
        <span>${name} · ${formatTime(item.time) || '时间待定'}</span>${anchor(item.link, '面试链接')}
        ${item.time ? `<button data-action="toggleInterview" data-stage="${i + 1}">${item.done ? '撤销完成' : '标为完成'}</button>` : ''}
        ${item.note ? `<p>${esc(item.note)}</p>` : ''}
      </div>`;
    });
    return `<h3>投递进度</h3>
      <div class="track-line"><span>投递</span>
        <button class="mark" aria-pressed="${st.applied}" data-action="apply">${icon('checked')}${st.applied ? '已投递' : '标记投递'}</button>
      </div>
      <div class="track-line"><span>测评</span>
        <button class="mark" aria-pressed="${st.assess}" data-action="assess">${icon('checked')}${st.assess ? '已测评' : '标记测评'}</button>
        <button class="edit-link" data-action="editAssessment">编辑测评</button>
      </div>
      ${assessments(st).map(assessmentBox).join('')}<div class="assess-edit"></div>
      <div class="track-line"><span>面试</span><div class="itv-row">${chips.join('')}</div></div>
      <div class="itv-edit"></div>${rounds.join('')}
      <label class="track-line"><span>结果</span>
        <select class="offer-btn">${Object.entries(offers).map(([key, value]) =>
          `<option value="${key}" ${st.offer === key ? 'selected' : ''}>${value}</option>`).join('')}
        </select>
      </label>
      ${tracked ? '' : `<button class="hide-row" data-action="hide">${icon('hidden')}在看板中隐藏</button>`}`;
  }

  function refresh(id) {
    if (!detail.open || (id && detail.dataset.rid !== id)) return;
    const row = store.state.catalog.byId.get(detail.dataset.rid);
    if (!row) return detail.close();
    body.innerHTML = information(row) + render(store.get(row.id));
  }

  function open(id) {
    detail.dataset.rid = id;
    detail.showModal();
    refresh(id);
    detail.scrollTop = 0;
  }

  function save(id, next, message) {
    if (store.save(id, next)) toast(message);
  }

  function editor(box, html, submit, clear) {
    body.querySelectorAll('.show').forEach(node => node.classList.remove('show'));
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
      <input aria-label="测评截止日期" type="date" value="${esc(item.deadline)}">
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
    const inputs = `<label>${stages[stage - 1]}时间<input type="datetime-local" value="${formatTime(current.time).replace(' ', 'T')}"></label>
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

  body.onchange = e => {
    if (!e.target.matches('.offer-btn')) return;
    const id = detail.dataset.rid;
    const offer = e.target.value;
    if (!store.save(id, { ...store.get(id), offer })) return refresh(id);
    toast('投递结果已更新');
  };
  body.onclick = event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = detail.dataset.rid;
    const st = store.get(id);
    const stage = button.dataset.stage;
    switch (button.dataset.action) {
      case 'hide':
        if (store.hide([...store.state.hided, id])) detail.close();
        return;
      case 'apply': return toggleApplied(id);
      case 'assess': {
        const list = assessments(st).map(item => ({ ...item, done: !st.assess }));
        const next = list.length ? setAssessments(st, list) : { ...st, assess: !st.assess };
        return save(id, next, next.assess ? '已标记测评' : '已取消测评');
      }
      case 'editAssessment': return editAssessment(id, st, body.querySelector('.assess-edit'));
      case 'editInterview': return editInterview(id, st, body.querySelector('.itv-edit'), stage);
      case 'toggleInterview': {
        const item = st.itv[stage];
        const next = setInterview(st, stage, { ...item, done: !item.done });
        return save(id, next, item.done ? '已取消完成' : '该轮面试已完成');
      }
    }
  };
  return { open, refresh, label, toggleApplied };
}
