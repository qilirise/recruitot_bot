function createReminders(store) {
  'use strict';
  const { el, text, esc, icon, toast, modal, anchor, strips, readLinks, webUrl } = UI;
  const { assessments, newAssessment, setAssessments, setInterview, stages, dateKey, formatTime } = Recruitment;
  const agenda = el('agenda');
  const toggle = el('agendaToggle');
  let editing;

  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起日程' : '展开所有日程');
  }
  toggle.onclick = () => expand(toggle.getAttribute('aria-expanded') !== 'true');

  function fields() {
    const test = el('addType').value === 'assess';
    el('addAssessFields').hidden = !test;
    el('addItvFields').hidden = test;
  }

  function open(type, event = null) {
    editing = event;
    el('addNameList').replaceChildren();
    // 编辑始终绑定原记录，避免同名不同批次的提醒被转到另一家公司。
    text('addItemTitle', editing ? '编辑日程' : '添加日程');
    text('addItemSubmit', editing ? '保存修改' : '添加日程');
    el('addName').readOnly = !!editing;
    el('addType').disabled = !!editing;
    el('addItvStage').disabled = !!editing;
    el('addName').value = event?.name || '';
    el('addType').value = type;
    el('addStrips').innerHTML = strips(event?.it?.links);
    el('addDeadline').value = event?.it?.deadline || '';
    el('addItvStage').value = event?.stage || '1';
    el('addItvTime').value = formatTime(event?.item?.time).replace(' ', 'T');
    el('addItvLink').value = event?.item?.link || '';
    el('addItvNote').value = event?.item?.note || '';
    fields();
    modal('addItemModal', true);
    el(!editing ? 'addName' : event.it ? 'addDeadline' : 'addItvTime').focus();
  }

  function saveItem() {
    const name = el('addName').value.trim();
    if (!name) return toast('请输入公司名称');
    const row = editing || store.state.catalog.byName.get(name);
    const entry = row ? null : store.createEntry(name, '');
    const id = (row || entry).id;
    const st = store.get(id);
    let next;
    if (el('addType').value === 'assess') {
      const links = readLinks(el('addStrips'));
      if (!links) return;
      if (!links.length && !editing) return toast('请至少填写一个测评链接');
      const deadline = el('addDeadline').value;
      if (!deadline) return toast('请填写测评截止日期');
      const list = assessments(st);
      if (editing) {
        const current = list.find(it => it.id === editing.it.id);
        if (!current || current.done) return toast('这项测评已删除或完成');
        next = setAssessments(st, list.map(it => it === current ? { ...it, links, deadline } : it));
      } else {
        next = setAssessments(st, [...list, newAssessment(links, deadline)]);
      }
    } else {
      const value = el('addItvTime').value;
      const stage = Number(el('addItvStage').value);
      const link = el('addItvLink').value.trim();
      const note = el('addItvNote').value.trim();
      if (!value) return toast('请填写面试时间');
      if (link && !webUrl(link)) return toast('请填写有效的面试链接');
      const current = st.itv[stage];
      if (editing && (!current || current.done)) return toast('这场面试已删除或完成');
      if (!editing && current && !confirm(`${name}已有${stages[stage - 1]}记录，确定替换吗？`)) return;
      next = setInterview(st, stage, { ...current, time: new Date(value).getTime(), note, link, done: false });
    }
    if (store.save(id, next, entry)) {
      modal('addItemModal', false);
      toast(editing ? '日程已更新' : '已添加日程');
    }
  }

  function act(event, action) {
    const { id, name, it, stage } = event;
    if (action === 'edit') return open(it ? 'assess' : 'interview', event);
    const remove = action === 'delete';
    if (remove && !confirm(`确认删除「${name}」的这项日程？`)) return;
    const st = store.get(id);
    let next;
    if (it) {
      const list = assessments(st);
      next = setAssessments(st, remove
        ? list.filter(item => item.id !== it.id)
        : list.map(item => item.id === it.id ? { ...item, done: true } : item));
    } else {
      next = setInterview(st, stage, remove ? null : { ...st.itv[stage], done: true });
    }
    if (store.save(id, next)) toast(remove ? '日程已删除' : '已标记完成');
  }

  function eventCard(event, index, today, tomorrow) {
    const { id, name, it, no, total, stage, label, item, job, time } = event;
    const day = time.slice(0, 10);
    const dateLabel = day === today ? '今天' : day === tomorrow ? '明天'
      : day.slice(0, 4) === today.slice(0, 4) ? day.slice(5).replace('-', ' 月 ') + ' 日' : day;
    const when = !day ? '未设截止日期' : dateLabel + (it ? '截止' : ' ' + time.slice(11));
    const overdue = day && day < today;
    const kind = it ? (total > 1 ? `第 ${no} 次测评` : '测评') : label;
    const links = it
      ? (it.links || []).map((url, i, list) => anchor(url, list.length > 1 ? `测评链接 ${i + 1}` : '测评链接')).join('')
      : anchor(item.link, '面试链接');
    const note = it ? (job === '自定义公司' ? '' : job) : item.note;
    const prefix = it ? 'rc' : 'irc';
    const data = it ? 'data-test' : 'data-round';
    return `<article class="${it ? 'reminder-card' : 'itv-remind-card'}" data-event="${index}"
        data-rid="${esc(id)}" ${it ? `data-aid="${esc(it.id)}"` : `data-stage="${stage}"`}>
      <div class="agenda-meta">
        <span class="agenda-type">${kind}</span>
        <span class="agenda-time ${overdue ? 'overdue' : day === today ? 'today' : ''}" title="${esc(time)}">
          ${overdue ? '已过期 · ' : ''}${esc(when)}
        </span>
      </div>
      <h3 class="${prefix}-name">${esc(name)}</h3>
      ${note ? `<p class="agenda-note" title="${esc(note)}">${esc(note)}</p>` : ''}
      ${links ? `<div class="agenda-links">${links}</div>` : ''}
      <div class="agenda-actions">
        <button class="${prefix}-done" ${data}="done">${icon('check')}完成</button>
        <button class="${prefix}-edit-btn" ${data}="edit">编辑</button>
        <button class="${prefix}-del" ${data}="delete">删除</button>
      </div>
    </article>`;
  }

  const empty = `<div class="agenda-empty">
    <svg width="96" height="72" viewBox="0 0 96 72" fill="none" aria-hidden="true">
      <ellipse cx="48" cy="62" rx="33" ry="4" fill="#edf6f1"/>
      <path d="M16 30C16 11 33 5 50 7s34 8 32 26-14 27-34 28S14 50 16 30" fill="#eff9f4"/>
      <g transform="rotate(-7 47 38)" stroke-linecap="round">
        <rect x="25" y="17" width="46" height="42" rx="7" fill="#aadfc9"/>
        <rect x="23" y="15" width="46" height="42" rx="7" fill="#fcfffe" stroke="#77bfa5" stroke-width="1.6"/>
        <path d="M24 27v-5q0-6 6-6h32q6 0 6 6v5" fill="#c4ecdc"/>
        <path d="M24 27h44" stroke="#91d2b9" stroke-width="1.5"/>
        <path d="M34 12v8m24-8v8" stroke="#42997e" stroke-width="3.4"/>
        <path d="M32 35h2m7 0h2m7 0h2m7 0h2M32 42h2m7 0h2m-11 7h2m7 0h2" stroke="#b9dfd0" stroke-width="3"/>
      </g>
      <circle cx="65" cy="49" r="13" fill="#4cbb94" stroke="white" stroke-width="2.5"/>
      <path d="m59 49 4 4 8-9" stroke="white" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M78 9q0 7 7 7-7 0-7 7 0-7-7-7 7 0 7-7M14 37q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5" fill="#75c5a7"/>
      <circle cx="16" cy="19" r="2.2" fill="#b1dfcd"/><circle cx="84" cy="33" r="2" fill="#cae9dc"/>
    </svg>
    <span>暂无待办日程</span>
  </div>`;

  function render({ tests, interviews }) {
    const today = dateKey();
    const tomorrow = dateKey(new Date(), 1);
    // 测评按本地截止日排在同日有具体时间的面试之后，未设置日期的放到最后。
    const events = [
      ...tests.map(test => ({ ...test, time: test.it.deadline || '' })),
      ...interviews.map(round => ({ ...round, time: formatTime(round.item.time) })),
    ];
    const sortKey = event => event.it ? (event.time || '9999-12-31') + ' 23:59:59' : event.time;
    events.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    toggle.hidden = !events.length;
    toggle.querySelector('span').textContent = events.length + ' 项';
    if (!events.length) expand(false);
    agenda.innerHTML = `<div class="agenda-count" role="status">
        测评 <span id="reminderCount">${tests.length}</span> 项，面试 <span id="itvRemindCount">${interviews.length}</span> 场
      </div>` + (events.map((event, i) => eventCard(event, i, today, tomorrow)).join('') || empty);
    agenda.onclick = e => {
      const button = e.target.closest('button');
      if (!button) {
        if (!toggle.hidden && toggle.offsetWidth > 0) expand(true);
        return;
      }
      act(events[button.closest('article').dataset.event], button.dataset.test || button.dataset.round);
    };
  }

  // 只生成与输入匹配的少量候选，避免每次打开日程都创建数千个 option。
  el('addName').oninput = e => {
    const query = e.target.value.trim().toLowerCase();
    const matches = [];
    if (query) {
      for (const name of store.state.catalog.byName.keys()) {
        if (name.toLowerCase().includes(query)) matches.push(new Option(name, name));
        if (matches.length === 30) break;
      }
    }
    el('addNameList').replaceChildren(...matches);
  };
  el('addItemSubmit').onclick = saveItem;
  el('addType').onchange = fields;
  document.querySelectorAll('[data-add]').forEach(btn => { btn.onclick = () => open(btn.dataset.add); });
  return { render };
}
