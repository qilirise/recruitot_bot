function createReminders(store) {
  'use strict';
  const { el, text, esc, toast, modal, anchor, strips, readLinks, webUrl } = UI;
  const { assessments, newAssessment, setAssessments, setInterview, stages, dateKey, formatTime } = Recruitment;

  function fields() {
    const test = el('addType').value === 'assess';
    text('addItemTitle', test ? '📝 添加测评' : '🎤 添加面试');
    el('addAssessFields').style.display = test ? '' : 'none';
    el('addItvFields').style.display = test ? 'none' : '';
  }

  let names;
  function open(type) {
    const catalog = store.state.catalog;
    if (names !== catalog.byName) {
      names = catalog.byName;
      el('addNameList').innerHTML = [...names.keys()].map(n => `<option value="${esc(n)}"></option>`).join('');
    }
    el('addType').value = type;
    el('addItemModal').querySelectorAll('input').forEach(input => { input.value = ''; });
    el('addItvStage').value = '1';
    el('addStrips').innerHTML = strips();
    fields();
    modal('addItemModal', true);
    el('addName').focus();
  }

  function addItem() {
    const name = el('addName').value.trim();
    if (!name) return toast('请输入公司名称');
    const row = store.state.catalog.byName.get(name);
    const entry = row ? null : store.createEntry(name, '');
    const id = (row || entry).id;
    const st = store.get(id);
    let next;
    if (el('addType').value === 'assess') {
      const links = readLinks(el('addStrips'));
      if (!links) return;
      if (!links.length) return toast('请至少填写一个测评链接');
      const deadline = el('addDeadline').value;
      if (!deadline) return toast('请填写测评截止日期');
      next = setAssessments(st, [...assessments(st), newAssessment(links, deadline)]);
    } else {
      const value = el('addItvTime').value;
      const stage = Number(el('addItvStage').value);
      const link = el('addItvLink').value.trim();
      const note = el('addItvNote').value.trim();
      if (!value) return toast('请填写面试时间');
      if (link && !webUrl(link)) return toast('请填写有效的面试链接');
      if (st.itv[stage] && !confirm(`${name}已有${stages[stage - 1]}记录，确定替换吗？`)) return;
      next = setInterview(st, stage, { time: new Date(value).getTime(), note, link, done: false });
    }
    // 提交时再创建自定义记录，校验未通过或取消时不留下空公司。
    if (store.save(id, next, entry)) {
      modal('addItemModal', false);
      toast('已添加提醒：' + name);
    }
  }

  function testCard({ id, it, name, job, no, total }, today) {
    const { links = [], deadline } = it;
    const days = (Date.parse(deadline) - Date.parse(today)) / 86400000;
    const cls = days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 3 ? 'soon' : '';
    const status = days < 0 ? '⚠️ 已过期' : days === 0 ? '🔥 今天截止' : days <= 3 ? '⏳ 即将到期' : '📅 待测评';
    const remain = !deadline ? '未填截止日期' : days < 0 ? `已过期 ${-days} 天` : days ? `剩 ${days} 天` : '今天截止';
    const badge = total > 1 ? `<span class="rc-no">第 ${no}/${total} 次</span>` : '';
    return `<div class="reminder-card ${cls}" data-rid="${esc(id)}" data-aid="${esc(it.id)}">
      <div class="rc-top"><span class="rc-name">${esc(name)}${badge}</span><span class="rc-status ${cls}">${status}</span></div>
      <div class="rc-link">${links.map((url, i) => anchor(url, '🔗 测评链接' + (links.length > 1 ? i + 1 : ''))).join(' · ') || '未填测评链接'}</div>
      <div class="rc-meta"><span class="dl ${cls}">⏰ 截止：${esc(deadline || '—')}</span>
        <button class="rc-edit-btn" data-test="edit">✏️ 编辑</button> · ${remain} · 🎯 ${esc(job.slice(0, 30))}
      </div>
      <div class="rc-btns">
        <button class="rc-done" data-test="done">✅ 完成</button>
        <button class="rc-del" data-test="delete">🗑️ 删除</button>
      </div>
      <div class="rc-dl-edit"></div>
    </div>`;
  }

  function onTestClick(event) {
    const action = event.target.dataset.test;
    if (!action) return;
    const card = event.target.closest('.reminder-card');
    const box = card.querySelector('.rc-dl-edit');
    const { rid, aid } = card.dataset;
    const st = store.get(rid);
    const list = assessments(st);
    const item = list.find(it => it.id === aid);
    if (!item) return;
    if (action === 'cancel') return box.classList.remove('show');
    if (action === 'edit') {
      document.querySelectorAll('.rc-dl-edit.show').forEach(node => node.classList.remove('show'));
      box.innerHTML = `<div class="strip-wrap">${strips(item.links)}</div>
        <input type="date" value="${esc(item.deadline)}">
        <button class="ok" data-test="save">保存</button>
        <button class="no" data-test="cancel">取消</button>`;
      box.classList.add('show');
      return;
    }
    let next;
    if (action === 'delete') {
      next = list.filter(it => it !== item);
    } else {
      let patch = { done: true };
      if (action === 'save') {
        const deadline = box.querySelector('[type=date]').value;
        if (!deadline) return toast('请选择日期');
        const links = readLinks(box);
        if (!links) return;
        patch = { deadline, links };
      }
      next = list.map(it => it === item ? { ...it, ...patch } : it);
    }
    if (store.save(rid, setAssessments(st, next))) toast('测评信息已更新');
  }

  function interviewCard({ id, name, stage, label, item }, today) {
    const time = formatTime(item.time);
    const days = (Date.parse(time.slice(0, 10)) - Date.parse(today)) / 86400000;
    const cls = days < 0 ? 'overdue' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : '';
    const when = days < 0 ? `已过 ${-days} 天` : days === 0 ? '🔥 今天' : days === 1 ? '明天' : `还有 ${days} 天`;
    return `<div class="itv-remind-card ${cls}" data-rid="${esc(id)}" data-stage="${stage}">
      <div class="irc-top"><span class="irc-name" title="${esc(name)}">${esc(name)}</span><span class="irc-time">${time}</span></div>
      <div class="irc-meta"><span class="irc-src">📋 ${label}</span><span class="irc-days ${cls}">${when}</span></div>
      ${item.note ? `<div class="irc-meta">📝 ${esc(item.note)}</div>` : ''}
      <div class="irc-link">${anchor(item.link, '🔗 面试链接（' + label + '）')}</div>
      <div class="irc-btns">
        <button class="irc-done" data-round="done">✅ 完成</button>
        <button class="irc-del" data-round="delete">🗑️ 删除</button>
      </div>
    </div>`;
  }

  function onInterviewClick(event) {
    const action = event.target.dataset.round;
    if (!action) return;
    const { rid, stage } = event.target.closest('.itv-remind-card').dataset;
    const st = store.get(rid);
    const next = action === 'done' ? { ...st.itv[stage], done: true } : null;
    if (store.save(rid, setInterview(st, stage, next))) toast(next ? '该轮面试已完成' : '已删除该轮面试');
  }

  function render({ tests, interviews }) {
    const today = dateKey();
    text('reminderCount', tests.length);
    text('itvRemindCount', interviews.length);
    el('reminderGrid').innerHTML = tests.map(card => testCard(card, today)).join('') ||
      '<div class="placeholder">暂无待测评提醒 🎉<br><small>点击「添加」或表格内「测评链接」设置提醒，同一公司可添加多次测评。</small></div>';
    el('itvRemindList').innerHTML = interviews.map(card => interviewCard(card, today)).join('') ||
      '<div class="placeholder">暂无面试安排 🎉<br><small>在追踪表中填写面试时间后，这里会自动提醒。</small></div>';
  }

  el('addItemSubmit').onclick = addItem;
  el('addType').onchange = fields;
  el('reminderGrid').onclick = onTestClick;
  el('itvRemindList').onclick = onInterviewClick;
  document.querySelectorAll('[data-add]').forEach(btn => { btn.onclick = () => open(btn.dataset.add); });
  return { render };
}
