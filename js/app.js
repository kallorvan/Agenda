// Interface da agenda: telas, formulários, lembretes e atalhos.
(() => {
  'use strict';

  const HOUR_PX = 48;
  const PRIORITIES = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  const REMINDERS = [
    ['', 'Sem lembrete'], ['0', 'Na hora'], ['5', '5 minutos antes'], ['10', '10 minutos antes'],
    ['15', '15 minutos antes'], ['30', '30 minutos antes'], ['60', '1 hora antes'],
    ['120', '2 horas antes'], ['1440', '1 dia antes'],
  ];
  const WEEKDAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const firstDay = () => Number(Store.data.settings.weekStart ?? 0);
  // Dias da semana na ordem escolhida nas configurações: [[0, 'Dom'], [1, 'Seg'], ...].
  const weekdays = () => Array.from({ length: 7 }, (_, i) => {
    const v = (firstDay() + i) % 7;
    return [v, WEEKDAY_NAMES[v]];
  });
  const weekStartOf = (key) => U.weekStart(key, firstDay());

  // Dias exibidos na semana que contém a data (sem sábado e domingo se estiverem ocultos).
  function weekDays(key) {
    const start = weekStartOf(key);
    return Array.from({ length: 7 }, (_, i) => U.addDays(start, i))
      .filter((d) => Store.data.settings.showWeekend || ![0, 6].includes(U.fromKey(d).getDay()));
  }
  const NOTIFIED_KEY = 'agenda.notified';
  const MISSED_DAYS = 7; // até quantos dias atrás o quadro avisa compromissos não concluídos
  const NOTIFY_DISMISSED_KEY = 'agenda.notifyDismissed';
  const HIDDEN_PROJECTS_KEY = 'agenda.hiddenProjects';
  const LAYOUT_KEY = 'agenda.layout';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = U.esc;
  const data = () => Store.data;
  const settings = () => Store.data.settings;

  const state = {
    view: 'week', date: U.todayKey(), taskTab: 'day', expanded: new Set(),
    noteId: null, noteQuery: '',
    miniMonth: null, // mês do calendário pequeno (null = acompanha a data exibida)
    hidden: new Set(), // projetos escondidos ('' = sem projeto)
    layout: { sidebar: true, panel: true },
  };
  let lastScrollKey = null;
  let lastMinute = U.nowTime();

  // ---------- Auxiliares ----------

  const projectOf = (id) => data().projects.find((p) => p.id === id);
  const projectColor = (id) => projectOf(id)?.color || 'var(--accent)';
  const projectKey = (id) => (id && projectOf(id) ? id : '');
  const matchesFilter = (item) => !state.hidden.has(projectKey(item.projectId));

  // Garante que o projeto de um item aberto esteja visível.
  function revealProject(id) {
    if (state.hidden.delete(projectKey(id))) saveHidden();
  }

  function saveHidden() {
    safeStorage(() => localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([...state.hidden])));
  }

  function saveLayout() {
    safeStorage(() => localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout)));
  }

  // Cor do texto sobre o bloco colorido: escuro em cores claras, branco nas demais.
  function textOn(color) {
    const m = /^#([0-9a-f]{6})$/i.exec(color || '');
    if (!m) return '#fff';
    const n = parseInt(m[1], 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#1a2030' : '#fff';
  }
  const filteredEvents = () => data().events.filter(matchesFilter);
  const filteredTasks = () => data().tasks.filter(matchesFilter);

  function safeStorage(fn, fallback) {
    try { return fn(); } catch (_) { return fallback; }
  }

  function projectChip(id) {
    const p = projectOf(id);
    return p ? `<span class="chip" style="--c:${esc(p.color)}"><i></i>${esc(p.name)}</span>` : '';
  }

  const NEW_PROJECT = '__novo__';
  const PROJECT_COLORS = ['#112346', '#E4536C', '#8E5AA8', '#0f8a6a', '#2B5FA8', '#C98A12', '#6B7A94', '#0b7285'];
  const nextProjectColor = (count = data().projects.length) => PROJECT_COLORS[count % PROJECT_COLORS.length];

  // allowNew acrescenta a opção "+ Novo projeto…", que abre o cadastro rápido.
  function fillProjectSelect(select, value, emptyLabel, { allowNew = false } = {}) {
    select.innerHTML =
      `<option value="">${esc(emptyLabel)}</option>` +
      data().projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') +
      (allowNew ? `<option value="${NEW_PROJECT}">+ Novo projeto…</option>` : '');
    select.value = value && projectOf(value) ? value : '';
    select.dataset.prev = select.value;
    select.dataset.empty = emptyLabel;
    if (allowNew) select.dataset.allowNew = '1';
  }

  // ----- Cadastro rápido de projeto (dentro dos formulários) -----

  function closeProjectCreator() {
    $('.project-creator')?.remove();
  }

  function openProjectCreator(select) {
    closeProjectCreator();
    const box = document.createElement('div');
    box.className = 'project-creator';
    box.innerHTML = `
      <input type="color" class="pc-color" value="${nextProjectColor()}" aria-label="Cor do novo projeto">
      <input class="pc-name" maxlength="60" placeholder="Nome do novo projeto" autocomplete="off" aria-label="Nome do novo projeto">
      <button type="button" class="btn primary small" data-pc="ok">Criar</button>
      <button type="button" class="btn ghost small" data-pc="cancel">Cancelar</button>`;
    (select.closest('.row') || select.closest('.field') || select.closest('.note-head') || select).after(box);

    const cancel = () => {
      select.value = select.dataset.prev || '';
      closeProjectCreator();
      select.focus();
    };
    const create = () => {
      const name = $('.pc-name', box).value.trim();
      if (!name) return $('.pc-name', box).focus();
      let project = data().projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (!project) {
        project = { id: U.uid(), name, color: $('.pc-color', box).value };
        Store.upsert('projects', project);
        toast(`Projeto criado: ${name}`);
      }
      fillProjectSelect(select, project.id, select.dataset.empty, { allowNew: true });
      renderSidebar();
      closeProjectCreator();
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.focus();
    };
    box.addEventListener('click', (e) => {
      const action = e.target.closest('[data-pc]')?.dataset.pc;
      if (action === 'ok') create();
      if (action === 'cancel') cancel();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); create(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    });
    $('.pc-name', box).focus();
  }

  // Projeto escolhido no select, ignorando a opção "+ Novo projeto…" ainda não concluída.
  function selectedProject(select) {
    const value = select.value === NEW_PROJECT ? select.dataset.prev : select.value;
    return value || null;
  }

  function onProjectSelectChange(e) {
    const select = e.target;
    if (!(select instanceof HTMLSelectElement) || !select.dataset.allowNew) return;
    if (select.value === NEW_PROJECT) openProjectCreator(select);
    else { select.dataset.prev = select.value; closeProjectCreator(); }
  }

  function fillReminderSelect(select, value) {
    select.innerHTML = REMINDERS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    select.value = value === null || value === undefined ? '' : String(value);
  }

  const parseReminder = (v) => (v === '' ? null : Number(v));

  function taskDueLabel(task, now = new Date()) {
    if (!task.dueDate) return 'Sem prazo';
    const status = Schedule.taskStatus(task, now);
    const day = U.relativeDay(task.dueDate);
    const text = task.dueTime ? `${day} ${task.dueTime}` : day;
    return status === 'overdue' ? `Atrasada · ${text}` : text;
  }

  // ---------- Renderização ----------

  function render() {
    flushNoteSave();
    closePopover();
    closeDayZoom(true);
    $$('.view-tabs [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
    $('#periodLabel').textContent = periodLabel();
    $('#periodEyebrow').textContent = periodEyebrow();
    $$('.view-tabs [data-view]').forEach((b) => b.setAttribute('aria-current', b.dataset.view === state.view ? 'page' : 'false'));
    ['#prevBtn', '#nextBtn', '#todayBtn'].forEach((sel) => ($(sel).hidden = state.view === 'notes'));
    $('#ctaNewEvent').innerHTML = state.view === 'notes' ? '＋ Nova anotação' : '＋ Novo compromisso';

    const app = $('#app');
    app.classList.toggle('notes-mode', state.view === 'notes');
    app.classList.toggle('sidebar-collapsed', !state.layout.sidebar);
    app.classList.toggle('panel-collapsed', !state.layout.panel);
    $('#panelToggle').classList.toggle('active', state.layout.panel);
    $('#panelToggle').hidden = state.view === 'notes';
    $('#sidebarToggle').hidden = state.view === 'notes';

    const view = $('#view');
    view.className = `view-${state.view}`;
    if (state.view === 'day') view.innerHTML = renderGrid([state.date]);
    else if (state.view === 'week') view.innerHTML = renderWeek();
    else if (state.view === 'notes') { view.innerHTML = renderNotes(); mountNoteEditor(); }
    else view.innerHTML = renderMonth();

    if (state.view !== 'notes') {
      renderSidebar();
      $('#rightPanel').innerHTML = renderRightPanel();
    }

    autoScroll();
    updateTitle();
  }

  // Linha pequena acima do título: o que está sendo mostrado.
  function periodEyebrow() {
    const today = U.todayKey();
    if (state.view === 'notes') return 'Anotações · reuniões e ideias';
    if (state.view === 'day') return state.date === today ? 'Dia em uso · hoje' : `Dia em uso · ${U.relativeDay(state.date, today)}`;
    if (state.view === 'week') return weekDays(state.date).includes(today) ? 'Semana em uso · semana atual' : 'Semana em uso';
    return state.date.slice(0, 7) === today.slice(0, 7) ? 'Mês em uso · mês atual' : 'Mês em uso';
  }

  function periodLabel() {
    if (state.view === 'notes') return 'Caderno de anotações';
    if (state.view === 'day') {
      const label = U.longDate(state.date);
      return label.charAt(0).toUpperCase() + label.slice(1);
    }
    if (state.view === 'week') {
      const days = weekDays(state.date);
      const start = days[0];
      const end = days[days.length - 1];
      return `${U.dayMonthShort(start)} – ${U.dayMonthShort(end)} de ${U.fromKey(end).getFullYear()}`;
    }
    const label = U.monthYear(state.date);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  function updateTitle() {
    const now = new Date();
    const overdue = data().tasks.filter((t) => Schedule.taskStatus(t, now) === 'overdue').length;
    const missed = Schedule.missedOccurrences(data().events, now, MISSED_DAYS).length;
    const total = overdue + missed;
    document.title = total ? `(${total}) Agenda` : 'Agenda';
  }

  // Rola a linha do tempo até a hora atual ao abrir um dia ou semana.
  function autoScroll() {
    const key = `${state.view}|${state.date}`;
    if (key === lastScrollKey) return;
    lastScrollKey = key;
    const scroller = $('.timeline-scroll');
    if (!scroller) return;
    const nowMin = U.toMin(U.nowTime()) - settings().dayStart * 60;
    scroller.scrollTop = Math.max(0, ((nowMin - 60) / 60) * HOUR_PX);
  }

  function hourLabels() {
    const { dayStart, dayEnd } = settings();
    let html = '';
    for (let h = dayStart; h < dayEnd; h++) {
      html += `<div class="hour-label" style="top:${(h - dayStart) * HOUR_PX}px">${U.pad(h)}:00</div>`;
    }
    return `<div class="hours" style="height:${(dayEnd - dayStart) * HOUR_PX}px">${html}</div>`;
  }

  function isVisible(occ) {
    const { dayStart, dayEnd } = settings();
    return U.toMin(occ.end) > dayStart * 60 && U.toMin(occ.start) < dayEnd * 60;
  }

  function renderTrack(key, occs) {
    const { dayStart, dayEnd } = settings();
    const startMin = dayStart * 60;
    const endMin = dayEnd * 60;
    const now = new Date();
    const today = U.todayKey();
    const nowMin = U.toMin(U.nowTime(now));
    const noted = new Set(data().notes.filter((n) => n.eventId).map((n) => `${n.eventId}|${n.eventDate}`));

    const blocks = Schedule.layout(occs.filter(isVisible)).map(({ occ, col, cols }) => {
      const ev = occ.event;
      const s = Math.max(U.toMin(occ.start), startMin);
      const e = Math.min(U.toMin(occ.end), endMin);
      const top = ((s - startMin) / 60) * HOUR_PX;
      const height = Math.max(((e - s) / 60) * HOUR_PX, 18);
      const past = occ.date < today || (occ.date === today && U.toMin(occ.end) <= nowMin);
      const size = height < 36 ? 'short' : height < 60 ? 'compact' : '';
      const missed = Schedule.isMissed(occ, now) && occ.date >= U.addDays(today, -MISSED_DAYS);
      const classes = ['event-block', size, past ? 'past' : '', occ.done ? 'done' : '', missed ? 'missed' : ''].join(' ');
      return `<div role="button" tabindex="0" class="${classes}" data-action="open-event" data-id="${esc(ev.id)}" data-date="${occ.date}"
          style="top:${top}px;height:${height}px;left:calc(${(col / cols) * 100}% + 1px);width:calc(${100 / cols}% - 3px);--c:${esc(projectColor(ev.projectId))};--fg:${textOn(projectColor(ev.projectId))}"
          title="${esc(`${occ.start}–${occ.end} ${ev.title}${occ.done ? ' (concluído)' : ''}`)}">
          ${eventCheck(occ)}
          <span class="ev-title">${esc(ev.title)}</span>
          <span class="ev-time">${occ.start}–${occ.end}${ev.repeat?.type && ev.repeat.type !== 'none' ? ' ↻' : ''}${noted.has(occ.key) ? ' 📝' : ''}</span>
          ${ev.location ? `<span class="ev-loc">${esc(ev.location)}</span>` : ''}
        </div>`;
    });

    const nowLine =
      key === today && nowMin >= startMin && nowMin < endMin
        ? `<div class="now-line" style="top:${((nowMin - startMin) / 60) * HOUR_PX}px"></div>`
        : '';

    return `<div class="track ${key === today ? 'is-today' : ''}" data-date="${key}" style="height:${(dayEnd - dayStart) * HOUR_PX}px">${blocks.join('')}${nowLine}</div>`;
  }

  function eventCheck(occ) {
    const label = occ.done ? 'Desmarcar como concluído' : 'Marcar como concluído';
    return `<button type="button" class="ev-check ${occ.done ? 'checked' : ''}" data-action="toggle-event-done" data-id="${esc(occ.event.id)}" data-date="${occ.date}" title="${label}" aria-label="${label}: ${esc(occ.event.title)}" aria-pressed="${occ.done}">${occ.done ? '✓' : ''}</button>`;
  }

  function outsideNote(occs) {
    const outside = occs.filter((o) => !isVisible(o));
    if (!outside.length) return '';
    return `<div class="outside-note">Fora do horário exibido:
      ${outside.map((o) => `<button type="button" class="link-btn" data-action="open-event" data-id="${esc(o.event.id)}" data-date="${o.date}">${state.view !== 'day' ? U.weekdayShort(o.date) + ' ' : ''}${o.start} ${esc(o.event.title)}</button>`).join(' · ')}
    </div>`;
  }

  // ----- Barra lateral: calendário pequeno e projetos -----

  function renderSidebar() {
    $('#miniCal').innerHTML = renderMiniCal();
    $('#projectsBox').innerHTML = renderProjectsBox();
  }

  function renderMiniCal() {
    const month = state.miniMonth || U.addMonths(state.date, 0);
    const start = weekStartOf(month);
    const end = U.addDays(start, 41);
    const today = U.todayKey();
    const busy = new Set(Schedule.occurrencesBetween(filteredEvents(), start, end).map((o) => o.date));
    const label = U.monthYear(month);
    const m = U.fromKey(month).getMonth();
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = U.addDays(start, i);
      const cls = [
        'mini-day',
        U.fromKey(d).getMonth() !== m ? 'other' : '',
        d === today ? 'is-today' : '',
        d === state.date ? 'is-selected' : '',
        busy.has(d) ? 'busy' : '',
      ].join(' ');
      cells += `<button type="button" class="${cls}" data-action="mini-day" data-date="${d}" aria-label="${esc(U.longDate(d))}">${U.fromKey(d).getDate()}</button>`;
    }
    return `<div class="mini-head">
        <span class="mini-label">${esc(label.charAt(0).toUpperCase() + label.slice(1))}</span>
        <button type="button" class="icon-btn small" data-action="mini-nav" data-dir="-1" aria-label="Mês anterior">‹</button>
        <button type="button" class="icon-btn small" data-action="mini-nav" data-dir="1" aria-label="Próximo mês">›</button>
      </div>
      <div class="mini-grid">${weekdays().map(([, l]) => `<span class="mini-wd">${l[0]}</span>`).join('')}${cells}</div>`;
  }

  function renderProjectsBox() {
    const row = (id, name, color) => `<li><label class="project-toggle" style="--c:${esc(color)}">
        <input type="checkbox" data-action="toggle-project" data-pid="${esc(id)}" ${state.hidden.has(id) ? '' : 'checked'}>
        <span class="box" aria-hidden="true"></span><span class="name">${esc(name)}</span></label></li>`;
    return `<div class="projects-head">
        <h3>Meus projetos</h3>
        <button type="button" class="icon-btn small" data-action="manage-projects" title="Criar ou editar projetos" aria-label="Criar ou editar projetos">＋</button>
      </div>
      <ul class="project-filter">
        ${data().projects.map((p) => row(p.id, p.name, p.color)).join('')}
        ${row('', 'Sem projeto', '#8a94a6')}
      </ul>`;
  }

  // ----- Painel direito: avisos e tarefas -----

  function renderRightPanel() {
    const key = state.view === 'day' ? state.date : U.todayKey();
    return renderSidePanel(renderTasksPanel(key));
  }

  function renderTasksPanel(key) {
    const now = new Date();
    const today = U.todayKey();
    const all = filteredTasks();
    let pending = [];
    let done = [];
    let empty = '';

    if (state.taskTab === 'day') {
      if (key === today) {
        pending = all.filter((t) => !t.done && (!t.dueDate || t.dueDate <= today));
        done = all.filter((t) => t.done && t.doneAt && U.toKey(new Date(t.doneAt)) === today);
        empty = 'Nenhuma tarefa para hoje. Adicione abaixo ou aproveite o respiro.';
      } else {
        pending = all.filter((t) => !t.done && t.dueDate === key);
        done = all.filter((t) => t.done && t.dueDate === key);
        empty = 'Nenhuma tarefa com prazo neste dia.';
      }
    } else if (state.taskTab === 'all') {
      pending = all.filter((t) => !t.done);
      empty = 'Nenhuma tarefa pendente.';
    } else {
      done = all.filter((t) => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
      empty = 'Nenhuma tarefa concluída ainda.';
    }

    const sorted = Schedule.sortTasks(pending, now);
    const items = [...sorted, ...done].map((t) => taskItem(t, now)).join('');
    const tab = (id, label) =>
      `<button type="button" class="${state.taskTab === id ? 'active' : ''}" data-action="task-tab" data-tab="${id}">${label}</button>`;

    const quickAdd = state.taskTab === 'done' ? '' : `
      <form class="quick-add" data-form="quick-task">
        <input name="title" maxlength="200" autocomplete="off" placeholder="${state.taskTab === 'day' ? `Nova tarefa para ${U.relativeDay(key).toLowerCase()}…` : 'Nova tarefa sem prazo…'}" aria-label="Nova tarefa">
        <select name="priority" aria-label="Prioridade">
          <option value="alta">Alta</option><option value="media" selected>Média</option><option value="baixa">Baixa</option>
        </select>
        <button type="submit" class="btn small">Adicionar</button>
      </form>`;

    return `<section class="panel tasks-panel">
      <div class="panel-head">
        <h2>Tarefas <span class="count">${sorted.length}</span></h2>
        <div class="segmented small">${tab('day', key === today ? 'Hoje' : 'Do dia')}${tab('all', 'Todas')}${tab('done', 'Concluídas')}</div>
      </div>
      ${quickAdd}
      ${items ? `<ul class="task-list">${items}</ul>` : `<p class="empty">${empty}</p>`}
    </section>`;
  }

  function progressBadge(t) {
    const { done, total } = Schedule.itemProgress(t);
    if (!total) return '';
    return `<span class="progress ${done === total ? 'complete' : ''}" title="${done} de ${total} itens marcados">
      <span class="bar"><i style="width:${Math.round((done / total) * 100)}%"></i></span>${done}/${total}</span>`;
  }

  function taskItem(t, now) {
    const status = Schedule.taskStatus(t, now);
    const canSnooze = status === 'overdue' || status === 'today';
    const items = Array.isArray(t.items) ? t.items : [];
    const open = items.length > 0 && state.expanded.has(t.id);
    const expand = items.length
      ? `<button type="button" class="icon-btn small expand ${open ? 'open' : ''}" data-action="expand-task" data-id="${esc(t.id)}" aria-expanded="${open}" aria-label="${open ? 'Recolher' : 'Mostrar'} itens de ${esc(t.title)}">›</button>`
      : '';
    const subitems = open
      ? `<ul class="subitems">${items.map((i) => `<li class="${i.done ? 'done' : ''}"><label>
          <input type="checkbox" data-action="toggle-item" data-id="${esc(t.id)}" data-item="${esc(i.id)}" ${i.done ? 'checked' : ''}>
          <span>${esc(i.text)}</span></label></li>`).join('')}</ul>`
      : '';
    return `<li class="task status-${status}">
      ${expand}
      <input type="checkbox" class="task-check" data-action="toggle-task" data-id="${esc(t.id)}" ${t.done ? 'checked' : ''} aria-label="Concluir ${esc(t.title)}">
      <button type="button" class="task-body" data-action="open-task" data-id="${esc(t.id)}">
        <span class="task-title">${esc(t.title)}</span>
        <span class="task-meta">
          <span class="prio prio-${esc(t.priority)}">${PRIORITIES[t.priority] || 'Média'}</span>
          <span class="due">${esc(taskDueLabel(t, now))}</span>
          ${progressBadge(t)}
          ${projectChip(t.projectId)}
        </span>
      </button>
      ${canSnooze ? `<button type="button" class="btn ghost small snooze" data-action="snooze-task" data-id="${esc(t.id)}" title="Mudar o prazo para ${esc(snoozeLabel())}">Adiar p/ ${esc(snoozeLabel())}</button>` : ''}
      ${subitems}
    </li>`;
  }

  function renderSidePanel(tasksHtml = '') {
    const now = new Date();
    const today = U.todayKey();
    const nowHM = U.nowTime(now);
    const events = filteredEvents();

    const happening = Schedule.occurrencesBetween(events, today, today).filter((o) => !o.done && o.start <= nowHM && o.end > nowHM);
    const upcoming = Schedule.occurrencesBetween(events, today, U.addDays(today, 14))
      .filter((o) => !o.done && (o.date > today || o.start > nowHM))
      .slice(0, 6);
    const overdue = Schedule.sortTasks(filteredTasks().filter((t) => Schedule.taskStatus(t, now) === 'overdue'), now);
    const missed = Schedule.missedOccurrences(events, now, MISSED_DAYS);

    const occItem = (o, extra = '') => {
      const ev = o.event;
      const link = U.isUrl(ev.location) ? `<a class="join" href="${esc(ev.location.trim())}" target="_blank" rel="noopener noreferrer">Entrar ↗</a>` : '';
      return `<li class="side-item ${extra}" style="--c:${esc(projectColor(ev.projectId))}">
        ${eventCheck(o)}
        <button type="button" class="side-body" data-action="open-event" data-id="${esc(ev.id)}" data-date="${o.date}">
          <span class="side-when">${U.relativeDay(o.date)} · ${o.start}–${o.end}</span>
          <span class="side-title">${esc(ev.title)}</span>
          ${ev.location && !link ? `<span class="side-loc">${esc(ev.location)}</span>` : ''}
        </button>${link}
      </li>`;
    };

    const lastBackup = settings().lastBackup;
    const hasData = data().events.length + data().tasks.length + data().notes.length > 0;
    const backupDue = hasData && (!lastBackup || Date.now() - lastBackup > 7 * 86400000);

    return `
      ${happening.length ? `<section class="panel side-section now">
        <h2>Acontecendo agora</h2><ul class="side-list">${happening.map((o) => occItem(o, 'is-now')).join('')}</ul>
      </section>` : ''}

      ${missed.length ? `<section class="panel side-section missed-section">
        <div class="side-head">
          <h2>Não concluídos <span class="count warn">${missed.length}</span></h2>
          ${missed.length > 1 ? '<button type="button" class="btn ghost small" data-action="complete-all-missed" title="Marcar todos como concluídos">Concluir todos</button>' : ''}
        </div>
        <p class="side-hint">Compromissos que já terminaram e não foram marcados como concluídos.</p>
        <ul class="side-list">${missed.map((o) => `<li class="side-item missed" style="--c:${esc(projectColor(o.event.projectId))}">
            ${eventCheck(o)}
            <button type="button" class="side-body" data-action="open-event" data-id="${esc(o.event.id)}" data-date="${o.date}">
              <span class="side-when">${U.relativeDay(o.date)} · ${o.start}–${o.end}</span>
              <span class="side-title">${esc(o.event.title)}</span>
            </button>
            <button type="button" class="btn ghost small" data-action="dismiss-event" data-id="${esc(o.event.id)}" data-date="${o.date}" title="Tirar do aviso sem marcar como concluído (ex.: não aconteceu)">Ignorar</button>
          </li>`).join('')}</ul>
      </section>` : ''}

      ${tasksHtml}

      <section class="panel side-section ${overdue.length ? 'has-overdue' : ''}">
        <h2>Atrasadas <span class="count ${overdue.length ? 'danger' : ''}">${overdue.length}</span></h2>
        ${overdue.length ? `<ul class="side-list">${overdue.map((t) => `<li class="side-item overdue">
            <button type="button" class="side-body" data-action="open-task" data-id="${esc(t.id)}">
              <span class="side-when">${esc(taskDueLabel(t, now))} · ${PRIORITIES[t.priority] || 'Média'}</span>
              <span class="side-title">${esc(t.title)}</span>
            </button>
            <button type="button" class="btn ghost small" data-action="snooze-task" data-id="${esc(t.id)}" title="Adiar para ${esc(snoozeLabel())}">${esc(snoozeLabel().replace(/^./, (c) => c.toUpperCase()))}</button>
          </li>`).join('')}</ul>` : '<p class="empty">Nada atrasado. Muito bem!</p>'}
      </section>

      <section class="panel side-section">
        <h2>Próximos compromissos</h2>
        ${upcoming.length ? `<ul class="side-list">${upcoming.map((o) => occItem(o)).join('')}</ul>` : '<p class="empty">Nenhum compromisso nos próximos 14 dias.</p>'}
      </section>

      ${backupDue ? `<section class="panel side-section backup-hint">
        <p>${lastBackup ? 'Seu último backup tem mais de 7 dias.' : 'Você ainda não fez nenhum backup.'} Os dados ficam só neste navegador.</p>
        <button type="button" class="btn small" data-action="export">Exportar backup agora</button>
      </section>` : ''}`;
  }

  // ----- Semana -----

  function renderWeek() {
    return renderGrid(weekDays(state.date));
  }

  // Grade de horários para um ou mais dias (Dia = 1 coluna, Semana = 5 ou 7).
  function renderGrid(days) {
    const n = days.length;
    const today = U.todayKey();
    const now = new Date();
    const occs = Schedule.occurrencesBetween(filteredEvents(), days[0], days[n - 1]);
    const tasks = filteredTasks().filter((t) => t.dueDate && t.dueDate >= days[0] && t.dueDate <= days[n - 1]);

    const head = days.map((d) => `<button type="button" class="week-day-head ${d === today ? 'is-today' : ''}" data-action="goto-day" data-date="${d}">
        <span>${U.weekdayShort(d)}</span><strong>${U.fromKey(d).getDate()}</strong></button>`).join('');

    const allDay = days.map((d) => {
      const list = Schedule.sortTasks(tasks.filter((t) => t.dueDate === d && !t.done), now)
        .concat(tasks.filter((t) => t.dueDate === d && t.done));
      return `<div class="allday-cell">${list.map((t) => taskChip(t, now)).join('')}</div>`;
    }).join('');

    return `<section class="panel week-panel">
      ${outsideNote(occs)}
      <div class="timeline-scroll week-scroll">
        <div class="week-sticky" style="--n:${n}">
          <div class="week-head"><div></div>${head}</div>
          <div class="week-allday"><div class="allday-label">Tarefas</div>${allDay}</div>
        </div>
        <div class="timeline" style="--n:${n}">${hourLabels()}${days.map((d) => renderTrack(d, occs.filter((o) => o.date === d))).join('')}</div>
      </div>
    </section>`;
  }

  function taskChip(t, now) {
    const status = Schedule.taskStatus(t, now);
    return `<button type="button" class="task-chip status-${status} prio-${esc(t.priority)}" data-action="open-task" data-id="${esc(t.id)}" title="${esc(t.title)}">
      <span class="box">${t.done ? '✓' : ''}</span><span class="txt">${t.dueTime ? `${t.dueTime} ` : ''}${esc(t.title)}</span>${chipProgress(t)}</button>`;
  }

  function chipProgress(t) {
    const { done, total } = Schedule.itemProgress(t);
    return total ? `<span class="chip-progress">${done}/${total}</span>` : '';
  }

  // ----- Mês -----

  function renderMonth() {
    const first = U.addMonths(state.date, 0);
    const gridStart = weekStartOf(first);
    const firstDate = U.fromKey(first);
    const daysInMonth = new Date(firstDate.getFullYear(), firstDate.getMonth() + 1, 0).getDate();
    const offset = (firstDate.getDay() - firstDay() + 7) % 7;
    const weeks = Math.ceil((offset + daysInMonth) / 7);
    const last = U.addDays(gridStart, weeks * 7 - 1);
    const today = U.todayKey();
    const now = new Date();
    const occs = Schedule.occurrencesBetween(filteredEvents(), gridStart, last);
    const tasks = filteredTasks().filter((t) => t.dueDate && t.dueDate >= gridStart && t.dueDate <= last);
    const month = firstDate.getMonth();

    const headers = weekdays().map(([, l]) => `<div class="month-wd">${l}</div>`).join('');
    let cells = '';
    for (let i = 0; i < weeks * 7; i++) {
      const d = U.addDays(gridStart, i);
      const dayOccs = occs.filter((o) => o.date === d);
      const dayTasks = Schedule.sortTasks(tasks.filter((t) => t.dueDate === d && !t.done), now)
        .concat(tasks.filter((t) => t.dueDate === d && t.done));
      const items = [
        ...dayOccs.map((o) => `<button type="button" class="month-ev ${o.done ? 'done' : ''}" style="--c:${esc(projectColor(o.event.projectId))}" data-action="open-event" data-id="${esc(o.event.id)}" data-date="${d}" title="${esc(`${o.start} ${o.event.title}`)}"><b>${o.start}</b> ${esc(o.event.title)}</button>`),
        ...dayTasks.map((t) => taskChip(t, now)),
      ];
      const max = 3;
      const shown = items.slice(0, max).join('');
      const more = items.length > max ? `<span class="more">+${items.length - max} mais</span>` : '';
      cells += `<div class="month-cell ${U.fromKey(d).getMonth() !== month ? 'other' : ''} ${d === today ? 'is-today' : ''}" data-action="goto-day" data-date="${d}">
        <span class="mc-num">${U.fromKey(d).getDate()}</span>${shown}${more}</div>`;
    }
    return `<section class="panel month-panel"><div class="month-grid">${headers}${cells}</div></section>`;
  }


  // ----- Mês: aproximação do dia ao passar o mouse -----
  // Depois de um instante sobre o dia, abre um cartão maior no lugar da célula,
  // crescendo a partir dela, com todos os compromissos e tarefas daquele dia.

  const ZOOM_DELAY = 280;
  let zoomTimer = null;
  let zoomCloseTimer = null;
  let zoomDate = null;

  function dayZoomHtml(date) {
    const now = new Date();
    const occs = Schedule.occurrencesBetween(filteredEvents(), date, date);
    const dayTasks = filteredTasks().filter((t) => t.dueDate === date);
    const tasks = Schedule.sortTasks(dayTasks.filter((t) => !t.done), now).concat(dayTasks.filter((t) => t.done));
    const d = U.fromKey(date);
    const evs = occs.map((o) => {
      const missed = Schedule.isMissed(o, now);
      const where = o.event.location ? `<small>${esc(o.event.location)}</small>` : '';
      const status = o.done ? '<span class="dz-st ok">Concluído</span>' : missed ? '<span class="dz-st warn">Pendente</span>' : '';
      return `<button type="button" class="dz-ev ${o.done ? 'done' : ''}" style="--c:${esc(projectColor(o.event.projectId))}" data-action="open-event" data-id="${esc(o.event.id)}" data-date="${date}">
        <span class="dz-time">${o.start}<i>${o.end}</i></span><span class="dz-txt"><b>${esc(o.event.title)}</b>${where}</span>${status}</button>`;
    }).join('');
    const tks = tasks.map((t) => taskChip(t, now)).join('');
    const total = occs.length + tasks.length;
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const count = total ? `${plural(occs.length, 'compromisso')} · ${plural(tasks.length, 'tarefa')}` : 'Dia livre';
    return `<button type="button" class="dz-head ${date === U.todayKey() ? 'is-today' : ''}" data-action="goto-day" data-date="${date}" title="Abrir o dia">
        <span class="dz-num">${d.getDate()}</span>
        <span class="dz-id"><u>${esc(U.weekdayShort(date))} · ${esc(U.monthYear(date))}</u><b>${count}</b></span>
        <span class="dz-go" aria-hidden="true">›</span>
      </button>
      ${evs ? `<div class="dz-sec"><h4>Compromissos</h4>${evs}</div>` : ''}
      ${tks ? `<div class="dz-sec"><h4>Tarefas</h4>${tks}</div>` : ''}
      ${total ? '' : '<p class="dz-empty">Nada marcado para este dia.</p>'}
      <div class="dz-foot"><button type="button" class="btn small" data-action="new-event" data-date="${date}">＋ Compromisso</button></div>`;
  }

  function openDayZoom(cell) {
    const zoom = $('#dayZoom');
    const date = cell.dataset.date;
    if (!zoom || !date || !cell.isConnected || !$('#popover').hidden) return;
    clearTimeout(zoomCloseTimer);
    $$('.month-cell.zoomed').forEach((c) => c.classList.remove('zoomed'));
    zoomDate = date;
    zoom.innerHTML = dayZoomHtml(date);
    zoom.classList.remove('open', 'closing');
    zoom.hidden = false;
    const r = cell.getBoundingClientRect();
    const margin = 8;
    const w = Math.min(Math.max(r.width * 2, 320), window.innerWidth - margin * 2);
    zoom.style.width = `${Math.round(w)}px`;
    zoom.style.maxHeight = `${Math.round(window.innerHeight - margin * 2)}px`;
    const h = zoom.offsetHeight;
    const left = Math.min(Math.max(margin, r.left + r.width / 2 - w / 2), window.innerWidth - w - margin);
    const top = Math.max(margin, Math.min(r.top + r.height / 2 - Math.max(h, r.height) / 2, window.innerHeight - h - margin));
    zoom.style.left = `${Math.round(left)}px`;
    zoom.style.top = `${Math.round(top)}px`;
    // Começa no tamanho e no lugar da célula e cresce até o cartão (efeito de aproximação).
    zoom.style.setProperty('--from', `translate(${Math.round(r.left - left)}px, ${Math.round(r.top - top)}px) scale(${(r.width / w).toFixed(3)}, ${Math.min(1, r.height / h).toFixed(3)})`);
    void zoom.offsetWidth;
    zoom.classList.add('open');
    cell.classList.add('zoomed');
  }

  function closeDayZoom(now = false) {
    clearTimeout(zoomTimer);
    clearTimeout(zoomCloseTimer);
    const zoom = $('#dayZoom');
    if (!zoom || zoom.hidden) return;
    const done = () => {
      zoom.hidden = true;
      zoom.innerHTML = '';
      zoom.classList.remove('open', 'closing');
    };
    zoomDate = null;
    $$('.month-cell.zoomed').forEach((c) => c.classList.remove('zoomed'));
    if (now || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
    zoom.classList.add('closing');
    zoomCloseTimer = setTimeout(done, 140);
  }

  function bindDayZoom() {
    const view = $('#view');
    const zoom = $('#dayZoom');
    zoom.addEventListener('click', onViewClick);
    if (!window.matchMedia('(hover: hover)').matches) return;
    view.addEventListener('mouseover', (e) => {
      const cell = state.view === 'month' && e.target.closest('.month-cell');
      if (!cell || cell.dataset.date === zoomDate) return;
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => openDayZoom(cell), ZOOM_DELAY);
    });
    view.addEventListener('mouseout', (e) => {
      const cell = e.target.closest('.month-cell');
      if (cell && !cell.contains(e.relatedTarget)) clearTimeout(zoomTimer);
    });
    zoom.addEventListener('mouseleave', (e) => {
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('#popover')) return;
      closeDayZoom();
    });
    // Abrir uma tarefa, o dia ou um novo compromisso fecha a aproximação.
    zoom.addEventListener('click', (e) => {
      const el = e.target.closest('[data-action]');
      if (el && el.dataset.action !== 'open-event') setTimeout(() => closeDayZoom(true));
    });
    view.addEventListener('scroll', () => closeDayZoom(true), true);
    window.addEventListener('resize', () => closeDayZoom(true));
  }

  // ---------- Ações na tela ----------

  function goto(view, date) {
    if (state.view === 'notes' && view !== 'notes') { flushNoteSave(); discardIfEmpty(state.noteId); }
    state.view = view;
    if (date) { state.date = date; state.miniMonth = null; }
    render();
  }

  function navigate(dir) {
    if (state.view === 'notes') return;
    if (state.view === 'day') state.date = U.addDays(state.date, dir);
    else if (state.view === 'week') state.date = U.addDays(state.date, dir * 7);
    else state.date = U.addMonths(state.date, dir);
    state.miniMonth = null;
    render();
  }

  function saveAndRender(collection, item) {
    Store.upsert(collection, item);
    render();
  }

  function toggleTask(id, done) {
    const task = data().tasks.find((t) => t.id === id);
    if (!task) return;
    const previous = { done: task.done, doneAt: task.doneAt };
    saveAndRender('tasks', { ...task, done, doneAt: done ? Date.now() : null });
    if (done) {
      toast(`Tarefa concluída: ${task.title}`, {
        action: 'Desfazer',
        onAction: () => saveAndRender('tasks', { ...data().tasks.find((t) => t.id === id), ...previous }),
      });
    }
  }

  // Marca ou desmarca a ocorrência de um compromisso como concluída.
  function toggleEventDone(id, date) {
    const ev = data().events.find((x) => x.id === id);
    if (!ev || !date) return;
    const completed = ev.completed || [];
    const done = !completed.includes(date);
    saveAndRender('events', { ...ev, completed: done ? [...completed, date] : completed.filter((d) => d !== date) });
    if (done) {
      toast(`Compromisso concluído: ${ev.title}`, {
        action: 'Desfazer',
        onAction: () => {
          const current = data().events.find((x) => x.id === id);
          if (current) saveAndRender('events', { ...current, completed: (current.completed || []).filter((d) => d !== date) });
        },
      });
    }
  }

  // Tira um compromisso do aviso de "não concluídos" sem marcá-lo como concluído.
  function dismissEvent(id, date) {
    const ev = data().events.find((x) => x.id === id);
    if (!ev || !date) return;
    saveAndRender('events', { ...ev, dismissed: [...(ev.dismissed || []), date] });
    toast(`Aviso ignorado: ${ev.title}`, {
      action: 'Desfazer',
      onAction: () => {
        const current = data().events.find((x) => x.id === id);
        if (current) saveAndRender('events', { ...current, dismissed: (current.dismissed || []).filter((d) => d !== date) });
      },
    });
  }

  function completeAllMissed() {
    const missed = Schedule.missedOccurrences(filteredEvents(), new Date(), MISSED_DAYS);
    if (!missed.length) return;
    const byEvent = new Map();
    for (const o of missed) byEvent.set(o.event.id, [...(byEvent.get(o.event.id) || []), o.date]);
    for (const [id, dates] of byEvent) {
      const ev = data().events.find((x) => x.id === id);
      Store.upsert('events', { ...ev, completed: [...(ev.completed || []), ...dates] });
    }
    render();
    toast(`${missed.length} compromissos marcados como concluídos.`, {
      action: 'Desfazer',
      onAction: () => {
        for (const [id, dates] of byEvent) {
          const ev = data().events.find((x) => x.id === id);
          if (ev) Store.upsert('events', { ...ev, completed: (ev.completed || []).filter((d) => !dates.includes(d)) });
        }
        render();
      },
    });
  }

  // Marca um item da lista. Marcar o último conclui a tarefa; desmarcar reabre.
  function toggleItem(taskId, itemId, done) {
    const task = data().tasks.find((t) => t.id === taskId);
    if (!task || !Array.isArray(task.items)) return;
    const before = { done: task.done, doneAt: task.doneAt };
    const items = task.items.map((i) => (i.id === itemId ? { ...i, done } : i));
    const allDone = items.every((i) => i.done);
    const updated = { ...task, items };
    if (allDone && !task.done) Object.assign(updated, { done: true, doneAt: Date.now() });
    if (!done && task.done) Object.assign(updated, { done: false, doneAt: null });
    saveAndRender('tasks', updated);
    if (updated.done && !task.done) {
      toast(`Todos os itens marcados. Tarefa concluída: ${task.title}`, {
        action: 'Desfazer',
        onAction: () => {
          const current = data().tasks.find((t) => t.id === taskId);
          if (!current) return;
          saveAndRender('tasks', {
            ...current,
            ...before,
            items: current.items.map((i) => (i.id === itemId ? { ...i, done: false } : i)),
          });
        },
      });
    }
  }

  // Próximo dia de trabalho: pula o fim de semana quando ele não é exibido.
  function snoozeTarget() {
    let key = U.addDays(U.todayKey(), 1);
    if (!settings().showWeekend) {
      while ([0, 6].includes(U.fromKey(key).getDay())) key = U.addDays(key, 1);
    }
    return key;
  }

  function snoozeLabel() {
    const key = snoozeTarget();
    return key === U.addDays(U.todayKey(), 1) ? 'amanhã' : U.weekdayShort(key);
  }

  function snoozeTask(id) {
    const task = data().tasks.find((t) => t.id === id);
    if (!task) return;
    const label = snoozeLabel();
    saveAndRender('tasks', { ...task, dueDate: snoozeTarget() });
    toast(`Adiada para ${label}: ${task.title}`);
  }

  function onViewClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) {
      const track = e.target.closest('.track');
      if (track && e.target === track) newEventAt(track, e);
      return;
    }
    const { action, id, date } = el.dataset;
    switch (action) {
      case 'open-event': return openEventPopover(id, date, el);
      case 'mini-day':
        state.date = date;
        state.miniMonth = null;
        return render();
      case 'mini-nav':
        state.miniMonth = U.addMonths(state.miniMonth || state.date, Number(el.dataset.dir));
        return renderSidebar();
      case 'toggle-project': {
        const pid = el.dataset.pid;
        if (el.checked) state.hidden.delete(pid);
        else state.hidden.add(pid);
        saveHidden();
        return render();
      }
      case 'manage-projects': return openSettings();
      case 'open-task': return openTaskDialog(id);
      case 'new-event': return openEventDialog(null, date);
      case 'toggle-task': return toggleTask(id, el.checked);
      case 'toggle-event-done': return toggleEventDone(id, date);
      case 'dismiss-event': return dismissEvent(id, date);
      case 'complete-all-missed': return completeAllMissed();
      case 'toggle-item': return toggleItem(id, el.dataset.item, el.checked);
      case 'expand-task':
        if (state.expanded.has(id)) state.expanded.delete(id);
        else state.expanded.add(id);
        return render();
      case 'snooze-task': return snoozeTask(id);
      case 'goto-day': return goto('day', date);
      case 'new-note': return newNote();
      case 'open-note': return openNote(id);
      case 'pin-note': return togglePin();
      case 'delete-note': return deleteNote();
      case 'export-note-md': return exportNoteMarkdown();
      case 'task-tab': state.taskTab = el.dataset.tab; return render();
      case 'export': return exportBackup();
    }
  }

  // Clique em um horário vazio abre o cadastro rápido naquele horário.
  function newEventAt(track, e) {
    const rect = track.getBoundingClientRect();
    const minutes = settings().dayStart * 60 + ((e.clientY - rect.top) / HOUR_PX) * 60;
    const start = Math.min(Math.floor(minutes / 30) * 30, 23 * 60);
    openQuickCreate(track.dataset.date, U.fromMin(start), { x: e.clientX, y: e.clientY });
  }

  function onViewSubmit(e) {
    const form = e.target.closest('[data-form="quick-task"]');
    if (!form) return;
    e.preventDefault();
    const title = form.title.value.trim();
    if (!title) return form.title.focus();
    Store.upsert('tasks', {
      id: U.uid(),
      title,
      priority: form.priority.value,
      dueDate: state.taskTab === 'day' ? state.date : null,
      dueTime: null,
      projectId: null,
      notes: '',
      done: false,
      doneAt: null,
      createdAt: Date.now(),
    });
    render();
    $('.quick-add input[name="title"]')?.focus();
  }

  // ---------- Cartão rápido e cadastro rápido ----------

  function toggleCreateMenu(open) {
    const menu = $('#createMenu');
    const show = open ?? menu.hidden;
    menu.hidden = !show;
    $('#createBtn').setAttribute('aria-expanded', String(show));
    if (show) menu.querySelector('button')?.focus();
  }

  function closePopover() {
    const pop = $('#popover');
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    pop.innerHTML = '';
    $$('.event-block.selected').forEach((b) => b.classList.remove('selected'));
    const zoom = $('#dayZoom');
    if (zoom && !zoom.hidden && !zoom.matches(':hover')) closeDayZoom();
  }

  // Posiciona o cartão ao lado do elemento clicado (ou do ponto clicado), sem sair da tela.
  function placePopover(pop, rect) {
    pop.hidden = false;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const margin = 8;
    let left = rect.right + margin;
    if (left + w > window.innerWidth - margin) left = rect.left - w - margin;
    if (left < margin) left = Math.max(margin, Math.min(window.innerWidth - w - margin, rect.left));
    let top = rect.top;
    if (top + h > window.innerHeight - margin) top = window.innerHeight - h - margin;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(Math.max(margin, top))}px`;
  }

  function repeatText(ev) {
    const r = ev.repeat || {};
    if (r.type === 'daily') return 'Todo dia';
    if (r.type === 'monthly') return `Todo mês, ${monthlyLabel(ev)}`;
    if (r.type === 'weekly') {
      const names = weekdays().filter(([v]) => (r.days || []).includes(v)).map(([, l]) => l.toLowerCase());
      return `Toda semana${names.length ? ` (${names.join(', ')})` : ''}`;
    }
    return '';
  }

  function openEventPopover(id, date, anchor) {
    const ev = data().events.find((x) => x.id === id);
    if (!ev) return;
    closePopover();
    const pop = $('#popover');
    const done = (ev.completed || []).includes(date);
    const occ = { event: ev, date, start: ev.start, end: ev.end, done, dismissed: (ev.dismissed || []).includes(date) };
    const missed = Schedule.isMissed(occ);
    const hasNote = data().notes.some((n) => n.eventId === ev.id && n.eventDate === (repeatText(ev) ? date : ev.date));
    const project = projectOf(ev.projectId);
    const when = U.longDate(date);
    const loc = ev.location
      ? (U.isUrl(ev.location)
        ? `<p class="pop-row"><span aria-hidden="true">🔗</span><a href="${esc(ev.location.trim())}" target="_blank" rel="noopener noreferrer">Entrar na reunião ↗</a></p>`
        : `<p class="pop-row"><span aria-hidden="true">📍</span>${esc(ev.location)}</p>`)
      : '';
    pop.dataset.id = id;
    pop.dataset.date = date;
    pop.className = 'popover event-pop';
    pop.setAttribute('aria-label', ev.title);
    pop.innerHTML = `
      <div class="pop-actions">
        <button type="button" class="icon-btn small" data-pop="edit" title="Editar" aria-label="Editar">✏️</button>
        <button type="button" class="icon-btn small" data-pop="delete" title="Excluir" aria-label="Excluir">🗑</button>
        <button type="button" class="icon-btn small" data-pop="close" title="Fechar" aria-label="Fechar">×</button>
      </div>
      <div class="pop-body">
        <div class="pop-title"><i class="dot" style="--c:${esc(projectColor(ev.projectId))}"></i>
          <h3 class="${done ? 'is-done' : ''}">${esc(ev.title)}</h3></div>
        <p class="pop-when">${esc(when.charAt(0).toUpperCase() + when.slice(1))} · ${ev.start}–${ev.end}</p>
        ${repeatText(ev) ? `<p class="pop-row muted"><span aria-hidden="true">↻</span>${esc(repeatText(ev))}</p>` : ''}
        ${loc}
        ${project ? `<p class="pop-row"><span aria-hidden="true">🏷</span>${esc(project.name)}</p>` : ''}
        ${ev.notes ? `<p class="pop-notes">${esc(ev.notes)}</p>` : ''}
        ${done ? '<p class="pop-status ok">✓ Concluído</p>' : missed ? '<p class="pop-status warn">Já terminou e não foi marcado como concluído</p>' : ''}
      </div>
      <div class="pop-foot">
        <button type="button" class="btn small ${done ? '' : 'primary'}" data-pop="done">${done ? '↺ Desmarcar' : '✓ Concluir'}</button>
        <button type="button" class="btn small" data-pop="notes">📝 ${hasNote ? 'Abrir anotações' : 'Anotações'}</button>
        ${missed ? '<button type="button" class="btn ghost small" data-pop="dismiss" title="Tirar do aviso sem concluir">Ignorar aviso</button>' : ''}
      </div>`;
    placePopover(pop, anchor.getBoundingClientRect());
    anchor.closest('.event-block')?.classList.add('selected');
    pop.querySelector('[data-pop="done"]').focus();
  }

  function openQuickCreate(date, start, point) {
    closePopover();
    const pop = $('#popover');
    const end = U.fromMin(Math.min(U.toMin(start) + 60, 23 * 60 + 59));
    const when = U.longDate(date);
    pop.className = 'popover quick-pop';
    pop.setAttribute('aria-label', 'Novo compromisso');
    pop.dataset.date = date;
    pop.dataset.start = start;
    pop.dataset.end = end;
    pop.innerHTML = `
      <form class="quick-create" data-form="quick-event">
        <div class="pop-actions"><button type="button" class="icon-btn small" data-pop="close" aria-label="Fechar">×</button></div>
        <input name="title" class="quick-title" maxlength="200" autocomplete="off" placeholder="Adicionar título" aria-label="Título do compromisso">
        <p class="pop-when">${esc(when.charAt(0).toUpperCase() + when.slice(1))} · ${start}–${end}</p>
        <p class="form-error" hidden></p>
        <div class="pop-foot">
          <button type="button" class="btn ghost small" data-pop="more">Mais opções</button>
          <span class="spacer"></span>
          <button type="submit" class="btn primary small">Salvar</button>
        </div>
      </form>`;
    placePopover(pop, { left: point.x, right: point.x, top: point.y - 20, bottom: point.y });
    pop.querySelector('.quick-title').focus();
  }

  function onQuickCreateSubmit(e) {
    e.preventDefault();
    const pop = $('#popover');
    const title = pop.querySelector('.quick-title')?.value.trim();
    if (!title) {
      showError(pop.querySelector('.form-error'), 'Informe um título.');
      return pop.querySelector('.quick-title').focus();
    }
    const { date, start, end } = pop.dataset;
    closePopover();
    saveAndRender('events', {
      id: U.uid(), exceptions: [], createdAt: Date.now(),
      title, date, start, end, location: '', projectId: null,
      reminder: settings().defaultReminder, repeat: { type: 'none', days: [], until: null }, notes: '',
    });
    toast('Compromisso criado.');
  }

  function onPopoverClick(e) {
    const action = e.target.closest('[data-pop]')?.dataset.pop;
    if (!action) return;
    const pop = $('#popover');
    const { id, date } = pop.dataset;
    const ev = data().events.find((x) => x.id === id);
    switch (action) {
      case 'close': return closePopover();
      case 'edit': closePopover(); return openEventDialog(id, date);
      case 'delete': return deleteEvent(ev, date);
      case 'done': closePopover(); return toggleEventDone(id, date);
      case 'dismiss': closePopover(); return dismissEvent(id, date);
      case 'notes': return openMeetingNotes(ev, date);
      case 'more': {
        const title = pop.querySelector('.quick-title')?.value || '';
        const start = pop.dataset.start;
        closePopover();
        openEventDialog(null, date, start);
        $('#eventForm').title.value = title;
        return;
      }
    }
  }

  // ---------- Caderno de anotações ----------

  let noteSaveTimer = null;

  const findNote = (id) => data().notes.find((n) => n.id === id);

  function visibleNotes() {
    return Notes.sortNotes(data().notes.filter(matchesFilter).filter((n) => Notes.matches(n, state.noteQuery)));
  }

  function currentNote() {
    const note = findNote(state.noteId);
    if (note && matchesFilter(note)) return note;
    const first = visibleNotes()[0];
    state.noteId = first ? first.id : null;
    return first || null;
  }

  function renderNotes() {
    const note = currentNote();
    return `<div class="notes-layout">
      <aside class="panel notes-side">
        <div class="notes-side-head">
          <input type="search" id="noteSearch" placeholder="Buscar anotações…" value="${esc(state.noteQuery)}" aria-label="Buscar anotações" autocomplete="off">
          <button type="button" class="btn primary small" data-action="new-note" title="Nova anotação">+ Nova</button>
        </div>
        <ul class="notes-list" id="notesList">${notesListHtml()}</ul>
      </aside>
      <section class="panel note-pane">${note ? noteEditorHtml(note) : `<div class="notes-empty">
          <p>${data().notes.length ? 'Nenhuma anotação aqui.' : 'Seu caderno está vazio.'}</p>
          <p class="muted">Use para ideias, procedimentos, contatos ou atas de reunião.</p>
          <button type="button" class="btn primary" data-action="new-note">+ Nova anotação</button>
        </div>`}</section>
    </div>`;
  }

  function noteUpdatedLabel(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const key = U.toKey(d);
    return key === U.todayKey() ? `Hoje ${U.nowTime(d)}` : U.relativeDay(key);
  }

  function notesListHtml() {
    const list = visibleNotes();
    if (!list.length) {
      return `<li class="empty">${state.noteQuery ? 'Nenhuma anotação encontrada.' : 'Nenhuma anotação ainda.'}</li>`;
    }
    return list.map((n) => `<li>
      <button type="button" class="note-item ${n.id === state.noteId ? 'active' : ''}" data-action="open-note" data-id="${esc(n.id)}" style="--c:${esc(projectColor(n.projectId))}">
        <span class="note-item-title">${n.pinned ? '<span class="pin-mark" title="Fixada">📌</span>' : ''}${esc(n.title || 'Sem título')}</span>
        <span class="note-item-preview">${esc((n.text || '').slice(0, 100)) || 'Sem conteúdo'}</span>
        <span class="note-item-meta">${esc(noteUpdatedLabel(n.updatedAt))}${n.eventId ? ' · 📅 reunião' : ''} ${projectChip(n.projectId)}</span>
      </button></li>`).join('');
  }

  function refreshNotesList() {
    const list = $('#notesList');
    if (list) list.innerHTML = notesListHtml();
  }

  function noteEventHtml(note) {
    if (!note.eventId) return '';
    const ev = data().events.find((e) => e.id === note.eventId);
    if (!ev) return '<p class="note-event missing">📅 O compromisso desta anotação foi excluído.</p>';
    return `<button type="button" class="note-event" data-action="goto-day" data-date="${esc(note.eventDate)}" title="Ir para o dia do compromisso">
      📅 ${esc(ev.title)} · ${esc(U.relativeDay(note.eventDate))} ${esc(ev.start)}–${esc(ev.end)} <span aria-hidden="true">→</span></button>`;
  }

  function noteEditorHtml(note) {
    const tool = (cmd, label, title) =>
      `<button type="button" class="tool" data-cmd="${cmd}" title="${title}" aria-label="${title}">${label}</button>`;
    return `<div class="note-head">
        <input class="note-title" id="noteTitle" value="${esc(note.title)}" placeholder="Título" maxlength="200" aria-label="Título da anotação" autocomplete="off">
        <div class="note-actions">
          <select id="noteProject" aria-label="Projeto da anotação"></select>
          <button type="button" class="icon-btn pin-btn ${note.pinned ? 'active' : ''}" data-action="pin-note" aria-pressed="${!!note.pinned}" title="${note.pinned ? 'Desafixar' : 'Fixar no topo'}" aria-label="${note.pinned ? 'Desafixar' : 'Fixar no topo'}">📌</button>
          <button type="button" class="btn ghost small" data-action="export-note-md" title="Salvar esta anotação como arquivo Markdown (.md)">⬇ .md</button>
          <button type="button" class="icon-btn" data-action="delete-note" title="Excluir anotação" aria-label="Excluir anotação">🗑</button>
        </div>
      </div>
      ${noteEventHtml(note)}
      <div class="note-toolbar" role="toolbar" aria-label="Formatação">
        ${tool('bold', '<b>B</b>', 'Negrito (Ctrl+B)')}
        ${tool('italic', '<i>I</i>', 'Itálico (Ctrl+I)')}
        ${tool('highlight', '<mark>Marcar</mark>', 'Marca-texto: destaca o texto selecionado (clique de novo para tirar)')}
        ${tool('heading', 'Título', 'Título de seção')}
        <span class="sep"></span>
        ${tool('insertUnorderedList', '• Lista', 'Lista com marcadores')}
        ${tool('insertOrderedList', '1. Lista', 'Lista numerada')}
        ${tool('checklist', '☑ Caixas', 'Lista com caixas de seleção')}
        <span class="sep"></span>
        ${tool('table', '▦ Tabela', 'Inserir tabela')}
        ${tool('image', '🖼 Imagem', 'Inserir imagem (ou cole um print com Ctrl+V)')}
        <input type="file" id="noteImageInput" accept="image/*" multiple hidden>
        <span class="table-tools" role="group" aria-label="Editar tabela">
          ${tool('row-add', '+ Linha', 'Adicionar linha abaixo')}
          ${tool('col-add', '+ Coluna', 'Adicionar coluna à direita')}
          ${tool('row-del', '− Linha', 'Remover esta linha')}
          ${tool('col-del', '− Coluna', 'Remover esta coluna')}
          ${tool('table-del', '✕ Tabela', 'Excluir a tabela')}
        </span>
      </div>
      <div class="note-body" id="noteBody" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Texto da anotação" data-placeholder="Escreva aqui…"></div>
      <p class="note-status" id="noteStatus">Salvo automaticamente · editada ${esc(noteUpdatedLabel(note.updatedAt).toLowerCase())}</p>`;
  }

  function mountNoteEditor() {
    const note = findNote(state.noteId);
    const body = $('#noteBody');
    if (!note || !body) return;
    body.innerHTML = Notes.sanitizeHtml(note.html);
    loadNoteImages(body);
    document.execCommand('defaultParagraphSeparator', false, 'p'); // Enter cria parágrafos, não <div>
    fillProjectSelect($('#noteProject'), note.projectId, 'Sem projeto', { allowNew: true });
  }

  function scheduleNoteSave() {
    clearTimeout(noteSaveTimer);
    const status = $('#noteStatus');
    if (status) status.textContent = 'Salvando…';
    noteSaveTimer = setTimeout(saveCurrentNote, 400);
  }

  function flushNoteSave() {
    if (!noteSaveTimer) return;
    clearTimeout(noteSaveTimer);
    saveCurrentNote();
  }

  function saveCurrentNote() {
    noteSaveTimer = null;
    const note = findNote(state.noteId);
    const body = $('#noteBody');
    if (!note || !body) return;
    const html = Notes.sanitizeHtml(body.innerHTML);
    Store.upsert('notes', {
      ...note,
      title: $('#noteTitle').value.trim(),
      html,
      text: Notes.toText(html),
      projectId: $('#noteProject').value === NEW_PROJECT ? note.projectId : $('#noteProject').value || null,
      updatedAt: Date.now(),
    });
    refreshNotesList();
    const status = $('#noteStatus');
    if (status) status.textContent = 'Salvo automaticamente';
  }

  // Anotação criada e deixada em branco não fica ocupando a lista.
  function discardIfEmpty(id) {
    const note = findNote(id);
    if (note && !note.title && !note.text && !note.eventId && !/data-checked|data-img|<table/.test(note.html || '')) {
      Store.remove('notes', id);
    }
  }

  function newNote(fields = {}) {
    flushNoteSave();
    discardIfEmpty(state.noteId);
    const now = Date.now();
    const note = {
      id: U.uid(), title: '', html: '', text: '', projectId: null,
      pinned: false, createdAt: now, updatedAt: now, ...fields,
    };
    Store.upsert('notes', note);
    state.noteId = note.id;
    state.noteQuery = '';
    state.view = 'notes';
    render();
    (note.title ? $('#noteBody') : $('#noteTitle'))?.focus();
    return note;
  }

  function openNote(id) {
    if (id === state.noteId) return;
    flushNoteSave();
    discardIfEmpty(state.noteId);
    state.noteId = id;
    render();
  }

  function togglePin() {
    flushNoteSave();
    const note = findNote(state.noteId);
    if (!note) return;
    Store.upsert('notes', { ...note, pinned: !note.pinned });
    render();
    toast(note.pinned ? 'Anotação desafixada.' : 'Anotação fixada no topo.');
  }

  async function deleteNote() {
    flushNoteSave();
    const note = findNote(state.noteId);
    if (!note) return;
    const choice = await askChoice('Excluir anotação', `Excluir "${note.title || 'Sem título'}"?`, [
      { label: 'Cancelar', value: '' },
      { label: 'Excluir', value: 'yes', kind: 'danger' },
    ]);
    if (!choice) return;
    Store.remove('notes', note.id);
    state.noteId = null;
    render();
    toast('Anotação excluída.', {
      action: 'Desfazer',
      onAction: () => {
        Store.upsert('notes', note);
        state.noteId = note.id;
        goto('notes');
      },
    });
  }

  // Abre (ou cria) a anotação ligada a uma ocorrência do compromisso.
  function openMeetingNotes(ev = editingEvent, occDate = editingOccurrence) {
    if (!ev) return;
    const date = ev.repeat?.type !== 'none' && occDate ? occDate : ev.date;
    if ($('#eventDialog').open) $('#eventDialog').close();
    closePopover();
    const existing = data().notes.find((n) => n.eventId === ev.id && n.eventDate === date);
    revealProject(existing ? existing.projectId : ev.projectId);
    if (existing) {
      flushNoteSave();
      if (state.noteId !== existing.id) discardIfEmpty(state.noteId);
      state.noteId = existing.id;
      state.noteQuery = '';
      goto('notes');
      $('#noteBody')?.focus();
      return;
    }
    newNote({
      title: `${ev.title} – ${U.fromKey(date).toLocaleDateString('pt-BR')}`,
      projectId: ev.projectId || null,
      eventId: ev.id,
      eventDate: date,
    });
  }

  // ----- Formatação -----

  function selectionLi() {
    const sel = window.getSelection();
    const node = sel && sel.anchorNode;
    const el = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
    const li = el && el.closest('li');
    return li && $('#noteBody').contains(li) ? li : null;
  }

  // ----- Tabelas -----

  function selectionCell() {
    const sel = window.getSelection();
    const node = sel && sel.anchorNode;
    const el = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
    const cell = el && el.closest('td, th');
    return cell && $('#noteBody')?.contains(cell) ? cell : null;
  }

  function placeCaret(cell) {
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  const emptyCell = (tag) => {
    const cell = document.createElement(tag);
    cell.innerHTML = '<br>';
    return cell;
  };

  // Mostra os botões de linha/coluna só com o cursor dentro de uma tabela.
  function updateTableTools() {
    $('.note-toolbar')?.classList.toggle('in-table', !!selectionCell());
  }

  function insertTable(cols = 3, bodyRows = 2) {
    const head = `<tr>${'<th><br></th>'.repeat(cols)}</tr>`;
    const row = `<tr>${'<td><br></td>'.repeat(cols)}</tr>`;
    const before = new Set($$('#noteBody table'));
    document.execCommand('insertHTML', false,
      `<table><thead>${head}</thead><tbody>${row.repeat(bodyRows)}</tbody></table><p><br></p>`);
    const table = $$('#noteBody table').find((t) => !before.has(t));
    const first = table?.querySelector('th');
    if (first) placeCaret(first);
  }

  function addRow(cell, focus = true) {
    const tr = cell.closest('tr');
    const table = tr.closest('table');
    const cols = tr.children.length;
    const row = document.createElement('tr');
    for (let i = 0; i < cols; i++) row.append(emptyCell('td'));
    if (tr.parentElement.tagName === 'THEAD') {
      let tbody = table.querySelector('tbody');
      if (!tbody) { tbody = document.createElement('tbody'); table.append(tbody); }
      tbody.prepend(row);
    } else {
      tr.after(row);
    }
    if (focus) placeCaret(row.children[Math.min(cell.cellIndex, cols - 1)]);
    return row;
  }

  function addColumn(cell) {
    const index = cell.cellIndex;
    for (const tr of cell.closest('table').rows) {
      const ref = tr.children[index];
      const tag = tr.parentElement.tagName === 'THEAD' ? 'th' : 'td';
      if (ref) ref.after(emptyCell(tag));
      else tr.append(emptyCell(tag));
    }
    placeCaret(cell.closest('tr').children[index + 1]);
  }

  function removeRow(cell) {
    const tr = cell.closest('tr');
    const table = tr.closest('table');
    if (tr.parentElement.tagName === 'THEAD') return toast('A linha de cabeçalho não pode ser removida. Use "✕ Tabela" para excluir a tabela.');
    const bodyRows = table.querySelectorAll('tbody tr');
    if (bodyRows.length <= 1) return toast('A tabela precisa de pelo menos uma linha.');
    const next = tr.nextElementSibling || tr.previousElementSibling;
    const index = cell.cellIndex;
    tr.remove();
    placeCaret(next.children[Math.min(index, next.children.length - 1)]);
  }

  function removeColumn(cell) {
    const table = cell.closest('table');
    const index = cell.cellIndex;
    if (cell.closest('tr').children.length <= 1) return toast('A tabela precisa de pelo menos uma coluna.');
    const tr = cell.closest('tr');
    for (const row of table.rows) row.children[index]?.remove();
    placeCaret(tr.children[Math.max(0, index - 1)]);
  }

  function removeTable(cell) {
    const table = cell.closest('table');
    const after = table.nextElementSibling;
    table.remove();
    if (after) placeCaret(after);
  }

  // Tab vai para a próxima célula; na última, cria uma linha nova.
  function onTableTab(e, cell) {
    e.preventDefault();
    const cells = [...cell.closest('table').querySelectorAll('th, td')];
    const i = cells.indexOf(cell);
    if (e.shiftKey) {
      if (i > 0) placeCaret(cells[i - 1]);
    } else if (i < cells.length - 1) {
      placeCaret(cells[i + 1]);
    } else {
      const row = addRow(cell, false);
      placeCaret(row.children[0]);
      scheduleNoteSave();
    }
  }

  function applyNoteCommand(cmd) {
    const body = $('#noteBody');
    if (!body) return;
    body.focus();
    document.execCommand('defaultParagraphSeparator', false, 'p');
    const tableOps = { 'row-add': addRow, 'col-add': addColumn, 'row-del': removeRow, 'col-del': removeColumn, 'table-del': removeTable };
    if (cmd === 'highlight') {
      toggleHighlight();
    } else if (cmd === 'image') {
      rememberSelection();
      $('#noteImageInput')?.click();
      return;
    } else if (cmd === 'table') {
      if (selectionCell()) return toast('Não dá para colocar uma tabela dentro de outra.');
      insertTable();
    } else if (tableOps[cmd]) {
      const cell = selectionCell();
      if (!cell) return toast('Clique numa célula da tabela primeiro.');
      tableOps[cmd](cell);
    } else if (cmd === 'heading') {
      const current = String(document.queryCommandValue('formatBlock')).toLowerCase();
      document.execCommand('formatBlock', false, current === 'h2' ? 'p' : 'h2');
    } else if (cmd === 'checklist') {
      const li = selectionLi();
      const ul = li && li.parentElement;
      if (ul && ul.matches('ul.checklist')) {
        document.execCommand('insertUnorderedList'); // desfaz a lista
      } else {
        if (!ul || ul.tagName !== 'UL') document.execCommand('insertUnorderedList');
        const list = selectionLi()?.parentElement;
        if (list && list.tagName === 'UL') {
          list.classList.add('checklist');
          list.querySelectorAll(':scope > li').forEach((item) => {
            if (!item.dataset.checked) item.dataset.checked = 'false';
          });
        }
      }
    } else {
      document.execCommand(cmd);
    }
    scheduleNoteSave();
    updateTableTools();
  }

  function onNoteBodyClick(e) {
    const li = e.target.closest('ul.checklist > li');
    if (!li || e.target !== li) return;
    // A caixa fica à esquerda do texto, fora da área do item.
    if (e.clientX > li.getBoundingClientRect().left + 2) return;
    li.dataset.checked = li.dataset.checked === 'true' ? 'false' : 'true';
    scheduleNoteSave();
  }

  function onNoteBodyKey(e) {
    const cell = e.key === 'Tab' && selectionCell();
    if (cell) return onTableTab(e, cell);
    if (e.key === 'Enter' && selectionLi()?.parentElement.matches('ul.checklist')) {
      // Item novo começa desmarcado (o navegador copia os atributos do anterior).
      setTimeout(() => {
        const li = selectionLi();
        if (li && li.parentElement.matches('ul.checklist')) li.dataset.checked = 'false';
      });
    }
  }

  function onNoteBodyPaste(e) {
    e.preventDefault();
    // Print (Win+Shift+S, PrtScn…) ou imagem copiada: entra como imagem.
    const files = [...(e.clipboardData?.items || [])]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (files.length) return insertImages(files);
    // Texto entra sem a formatação de outros programas.
    const text = e.clipboardData?.getData('text/plain') || '';
    document.execCommand('insertText', false, text);
  }

  function onNoteBodyDrop(e) {
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    insertImages(files);
  }

  // ----- Marca-texto -----

  // Destaca a seleção em amarelo; se ela já tiver destaque, remove.
  function toggleHighlight() {
    const body = $('#noteBody');
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const anchorMark = (sel.anchorNode?.nodeType === Node.ELEMENT_NODE ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest('mark');
    const marks = $$('mark', body).filter((m) => range.intersectsNode(m) || m === anchorMark);
    if (marks.length) {
      marks.forEach((m) => m.replaceWith(...m.childNodes));
      body.normalize();
    } else if (range.collapsed) {
      return toast('Selecione o texto que quer destacar.');
    } else {
      // O navegador aplica o fundo em trechos de vários parágrafos; depois viram <mark>.
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('hiliteColor', false, 'rgb(255, 236, 61)');
      document.execCommand('styleWithCSS', false, false);
      for (const el of $$('[style]', body)) {
        if (!el.style.backgroundColor) { el.removeAttribute('style'); continue; }
        const mark = document.createElement('mark');
        if (el.tagName === 'SPAN') {
          mark.append(...el.childNodes);
          el.replaceWith(mark);
        } else {
          mark.append(...el.childNodes);
          el.append(mark);
          el.removeAttribute('style');
        }
      }
    }
    scheduleNoteSave();
  }

  // ----- Imagens -----

  let savedRange = null;

  function rememberSelection() {
    const sel = window.getSelection();
    savedRange = sel.rangeCount && $('#noteBody')?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  }

  function restoreSelection() {
    const body = $('#noteBody');
    const sel = window.getSelection();
    body.focus();
    if (savedRange && body.contains(savedRange.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
    } else if (!body.contains(sel.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(body);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    savedRange = null;
  }

  async function insertImages(files) {
    const noteId = state.noteId;
    for (const file of files) {
      if (file.size > 25 * 1024 * 1024) { toast('Imagem muito grande (máximo 25 MB).', { kind: 'error' }); continue; }
      let src;
      const id = U.uid();
      try {
        src = await ImageStore.put(id, await ImageStore.compress(file));
      } catch (err) {
        console.error(err);
        toast('Não foi possível guardar a imagem neste navegador.', { kind: 'error' });
        return;
      }
      if (state.noteId !== noteId || !$('#noteBody')) return; // trocou de anotação enquanto processava
      restoreSelection();
      document.execCommand('insertHTML', false, `<img data-img="${id}" src="${src}" alt="Imagem colada"><p><br></p>`);
      rememberSelection();
    }
    savedRange = null;
    scheduleNoteSave();
  }

  async function loadNoteImages(root) {
    for (const img of $$('img[data-img]', root)) {
      img.alt = 'Imagem';
      const src = await ImageStore.url(img.dataset.img).catch(() => null);
      if (src) img.src = src;
      else { img.alt = 'Imagem não encontrada'; img.classList.add('missing'); }
    }
  }

  async function onImageInputChange(e) {
    const files = [...e.target.files].filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (files.length) await insertImages(files);
  }

  // ---------- Diálogos ----------

  function openModal(dialog) {
    dialog.showModal();
    const first = dialog.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea');
    if (first) first.focus();
  }

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = !msg;
  }

  // ----- Compromisso -----

  let editingEvent = null;
  let editingOccurrence = null;

  function openEventDialog(id, date, start) {
    const dialog = $('#eventDialog');
    const form = $('#eventForm');
    const ev = id ? data().events.find((x) => x.id === id) : null;
    editingEvent = ev;
    editingOccurrence = date || null;

    const startTime = start || defaultStartTime(date);
    const values = ev || {
      title: '', date: date || state.date, start: startTime, end: U.fromMin(Math.min(U.toMin(startTime) + 60, 23 * 60 + 59)),
      location: '', projectId: null, reminder: settings().defaultReminder,
      repeat: { type: 'none', days: [], until: null }, notes: '',
    };

    $('#eventDialogTitle').textContent = ev ? 'Editar compromisso' : 'Novo compromisso';
    form.title.value = values.title;
    form.date.value = values.date;
    form.start.value = values.start;
    form.end.value = values.end;
    form.location.value = values.location || '';
    fillProjectSelect(form.projectId, values.projectId, 'Sem projeto', { allowNew: true });
    fillReminderSelect(form.reminder, values.reminder);
    form.repeat.value = values.repeat?.type || 'none';
    form.until.value = values.repeat?.until || '';
    const rule = values.repeat?.type === 'monthly' && values.repeat.monthlyBy !== 'day' && values.repeat.monthlyBy
      ? Schedule.monthlyRule(values) : null;
    form.monthlyBy.value = rule ? 'weekday' : 'day';
    form.dataset.nth = rule ? rule.nth : '';
    form.dataset.weekday = rule ? rule.weekday : '';
    form.dataset.day = values.repeat?.type === 'monthly' && Number.isInteger(values.repeat.day) ? values.repeat.day : '';
    form.monthlyDay.innerHTML = '';
    form.dataset.lastDate = '';
    form.monthlyNth.innerHTML = ''; // limpa a escolha de um compromisso aberto antes
    form.monthlyWeekday.innerHTML = '';
    form.notes.value = values.notes || '';

    const days = values.repeat?.days?.length ? values.repeat.days : [U.fromKey(values.date).getDay()];
    $('#weekdaysList').innerHTML = weekdays().map(([v, l]) =>
      `<label class="day-toggle"><input type="checkbox" name="days" value="${v}" ${days.includes(v) ? 'checked' : ''}><span>${l}</span></label>`).join('');

    const occDate = ev ? (ev.repeat?.type !== 'none' && date ? date : ev.date) : null;
    form.done.checked = !!(ev && occDate && (ev.completed || []).includes(occDate));
    $('#eventDoneField').hidden = !ev;
    $('#eventDoneLabel').textContent = ev && ev.repeat?.type !== 'none' && occDate
      ? `Concluído em ${U.dayMonth(occDate)}` : 'Concluído';
    $('#eventDeleteBtn').hidden = !ev;
    $('#eventNotesBtn').hidden = !ev;
    if (ev) {
      const noteDate = ev.repeat?.type !== 'none' && date ? date : ev.date;
      const hasNote = data().notes.some((n) => n.eventId === ev.id && n.eventDate === noteDate);
      $('#eventNotesLabel').textContent = hasNote ? 'Abrir anotações da reunião' : 'Anotações da reunião';
    }
    $('#seriesHint').hidden = !(ev && ev.repeat?.type !== 'none');
    updateEventFormState();
    showError($('#eventError'), '');
    openModal(dialog);
  }

  // Sugere o próximo horário cheio (ou meia hora) quando o dia é hoje.
  function defaultStartTime(date) {
    const key = date || state.date;
    if (key !== U.todayKey()) return U.fromMin(Math.max(settings().dayStart, 9) * 60);
    const min = Math.ceil((U.toMin(U.nowTime()) + 1) / 30) * 30;
    return U.fromMin(Math.min(min, 23 * 60));
  }

  // ----- Repetição mensal -----

  const WEEKDAY_FULL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const isMasc = (weekday) => weekday === 0 || weekday === 6; // domingo e sábado
  const nthLabel = (nth, weekday) =>
    nth === -1 ? (isMasc(weekday) ? 'último' : 'última') : `${nth}${isMasc(weekday) ? 'º' : 'ª'}`;

  // Texto da regra mensal de um compromisso: "no dia 2" ou "toda 1ª segunda-feira do mês".
  function monthlyLabel(ev) {
    const r = ev.repeat || {};
    if (!r.monthlyBy || r.monthlyBy === 'day') {
      const day = Number.isInteger(r.day) ? r.day : U.fromKey(ev.date).getDate();
      return `no dia ${day}${day > 28 ? ' (ou no último dia, nos meses mais curtos)' : ''}`;
    }
    const { weekday, nth } = Schedule.monthlyRule(ev);
    return `${isMasc(weekday) ? 'todo' : 'toda'} ${nthLabel(nth, weekday)} ${WEEKDAY_FULL[weekday]} do mês`;
  }

  // Monta "Qual" (1ª…4ª, última) e "Dia da semana" (todos os dias), mantendo a escolha atual.
  function fillMonthlyOptions(form) {
    const date = form.date.value;
    if (!date) return;
    const pos = Schedule.weekdayPosition(date);
    const byWeekday = form.monthlyBy.value === 'weekday';
    $('#monthlyWeekdayRow').hidden = !byWeekday;
    $('#monthlyDayRow').hidden = byWeekday;

    // Dia do mês: 1 a 31, começando pelo dia da data de início.
    // Se a data de início mudar e o dia ainda acompanhava a data antiga, acompanha a nova.
    const last = form.dataset.lastDate;
    if (last && last !== date && Number(form.monthlyDay.value) === U.fromKey(last).getDate()) { form.monthlyDay.value = ''; form.dataset.day = ''; }
    form.dataset.lastDate = date;
    const day = form.monthlyDay.value !== '' ? Number(form.monthlyDay.value)
      : form.dataset.day !== '' ? Number(form.dataset.day) : U.fromKey(date).getDate();
    form.monthlyDay.innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">Dia ${i + 1}</option>`).join('');
    form.monthlyDay.value = String(day);

    const weekday = form.monthlyWeekday.value !== '' ? Number(form.monthlyWeekday.value)
      : form.dataset.weekday !== '' ? Number(form.dataset.weekday) : pos.weekday;
    const nth = form.monthlyNth.value !== '' ? Number(form.monthlyNth.value)
      : form.dataset.nth !== '' ? Number(form.dataset.nth) : (pos.n <= 4 ? pos.n : -1);
    form.monthlyWeekday.innerHTML = weekdays()
      .map(([v]) => `<option value="${v}">${WEEKDAY_FULL[v].replace(/^./, (c) => c.toUpperCase())}</option>`).join('');
    form.monthlyWeekday.value = String(weekday);
    form.monthlyNth.innerHTML = [1, 2, 3, 4, -1]
      .map((n) => `<option value="${n}">${nthLabel(n, weekday).replace(/^./, (c) => c.toUpperCase())}</option>`).join('');
    form.monthlyNth.value = String(nth);

    // Prévia das próximas datas, para conferir a regra antes de salvar.
    const preview = { id: '_', date, repeat: monthlyRepeat(form) };
    const next = Schedule.occurrencesBetween([preview], date, U.addDays(date, 400)).slice(0, 4).map((o) => U.dayMonth(o.date));
    const short = !byWeekday && day > 28 ? ' Nos meses sem esse dia, fica no último dia do mês.' : '';
    $('#monthlyPreview').textContent = next.length ? `Próximas datas: ${next.join(', ')}…${short}` : '';
  }

  function monthlyRepeat(form) {
    if (form.monthlyBy.value !== 'weekday') {
      const day = Number(form.monthlyDay.value) || U.fromKey(form.date.value).getDate();
      return { type: 'monthly', monthlyBy: 'day', day };
    }
    return {
      type: 'monthly',
      monthlyBy: 'weekday',
      nth: Number(form.monthlyNth.value),
      weekday: Number(form.monthlyWeekday.value),
    };
  }

  function updateEventFormState() {
    const form = $('#eventForm');
    const repeat = form.repeat.value;
    $('#weekdaysField').hidden = repeat !== 'weekly';
    $('#monthlyField').hidden = repeat !== 'monthly';
    if (repeat === 'monthly') fillMonthlyOptions(form);
    $('#untilField').classList.toggle('disabled', repeat === 'none');
    form.until.disabled = repeat === 'none';
    $('#eventDateLabel').textContent = repeat === 'none' ? 'Data' : 'Começa em';
    const link = $('#eventLink');
    const loc = form.location.value.trim();
    link.hidden = !U.isUrl(loc);
    if (U.isUrl(loc)) link.href = loc;
  }

  function submitEvent(e) {
    e.preventDefault();
    const form = $('#eventForm');
    const err = $('#eventError');
    const title = form.title.value.trim();
    const repeatType = form.repeat.value;
    const days = $$('input[name="days"]:checked', form).map((c) => Number(c.value));

    if (!title) return showError(err, 'Informe um título.');
    if (!form.date.value) return showError(err, 'Informe a data.');
    if (!form.start.value || !form.end.value) return showError(err, 'Informe o horário de início e de fim.');
    if (form.end.value <= form.start.value) return showError(err, 'O fim precisa ser depois do início.');
    if (repeatType === 'weekly' && !days.length) return showError(err, 'Escolha pelo menos um dia da semana.');
    if (repeatType !== 'none' && form.until.value && form.until.value < form.date.value) {
      return showError(err, 'A data final da repetição precisa ser depois do início.');
    }

    const ev = {
      ...(editingEvent || { id: U.uid(), exceptions: [], createdAt: Date.now() }),
      title,
      date: form.date.value,
      start: form.start.value,
      end: form.end.value,
      location: form.location.value.trim(),
      projectId: selectedProject(form.projectId),
      reminder: parseReminder(form.reminder.value),
      repeat: {
        type: repeatType,
        days: repeatType === 'weekly' ? days : [],
        until: repeatType !== 'none' && form.until.value ? form.until.value : null,
        ...(repeatType === 'monthly' ? (({ type, ...rest }) => rest)(monthlyRepeat(form)) : {}),
      },
      notes: form.notes.value.trim(),
      completed: eventCompletion(form, repeatType),
    };
    // Lembretes já disparados não devem impedir o aviso de um novo horário.
    if (editingEvent && (editingEvent.start !== ev.start || editingEvent.reminder !== ev.reminder)) {
      forgetNotified(ev.id);
    }
    $('#eventDialog').close();
    saveAndRender('events', ev);
    toast(editingEvent ? 'Compromisso atualizado.' : 'Compromisso criado.');
  }

  // Datas concluídas após salvar. Sem repetição, só a própria data importa;
  // com repetição, o checkbox vale para a ocorrência aberta.
  function eventCompletion(form, repeatType) {
    const checked = !!editingEvent && form.done.checked;
    if (repeatType === 'none') return checked ? [form.date.value] : [];
    const previous = (editingEvent?.completed || []).filter((d) => d !== editingOccurrence);
    const occ = editingOccurrence || form.date.value;
    return checked ? [...previous, occ] : previous;
  }

  async function deleteEvent(ev = editingEvent, occDate = editingOccurrence) {
    if (!ev) return;
    const editingOccurrence = occDate;
    const recurring = ev.repeat?.type && ev.repeat.type !== 'none';
    let choice;
    if (recurring && editingOccurrence) {
      choice = await askChoice('Excluir compromisso', `"${ev.title}" se repete. O que deseja excluir?`, [
        { label: 'Cancelar', value: '' },
        { label: `Só o de ${U.dayMonth(editingOccurrence)}`, value: 'one' },
        { label: 'Todas as repetições', value: 'all', kind: 'danger' },
      ]);
    } else {
      choice = await askChoice('Excluir compromisso', `Excluir "${ev.title}"?`, [
        { label: 'Cancelar', value: '' },
        { label: 'Excluir', value: 'all', kind: 'danger' },
      ]);
    }
    if (!choice) return;
    if ($('#eventDialog').open) $('#eventDialog').close();
    closePopover();
    if (choice === 'one') {
      saveAndRender('events', { ...ev, exceptions: [...(ev.exceptions || []), editingOccurrence] });
    } else {
      Store.remove('events', ev.id);
      render();
    }
    toast('Compromisso excluído.');
  }

  // ----- Tarefa -----

  let editingTask = null;
  let draftItems = [];

  function renderDraftItems() {
    const done = draftItems.filter((i) => i.done).length;
    $('#checklistEdit').innerHTML = draftItems.map((i) => `<li data-item="${esc(i.id)}" class="${i.done ? 'done' : ''}">
        <input type="checkbox" data-field="done" ${i.done ? 'checked' : ''} aria-label="Marcar item">
        <input data-field="text" value="${esc(i.text)}" maxlength="300" aria-label="Texto do item">
        <button type="button" class="icon-btn small" data-remove-item aria-label="Remover item">×</button>
      </li>`).join('');
    $('#itemsProgress').textContent = draftItems.length ? `${done}/${draftItems.length}` : '';
    $('#uncheckAllBtn').hidden = done === 0;
  }

  // Mantém "Concluída" coerente com os itens marcados.
  function syncDoneWithItems() {
    const form = $('#taskForm');
    if (!draftItems.length) return;
    form.done.checked = draftItems.every((i) => i.done);
  }

  function addDraftItems(texts) {
    for (const text of texts) draftItems.push({ id: U.uid(), text, done: false });
    if (texts.length) clearDoneCheckbox();
    renderDraftItems();
  }

  // Um item novo (não marcado) reabre a tarefa.
  function clearDoneCheckbox() {
    $('#taskForm').done.checked = false;
  }

  function onNewItemKey(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const input = e.target;
    addDraftItems(Schedule.parseItems(input.value));
    input.value = '';
  }

  function onNewItemPaste(e) {
    const text = e.clipboardData?.getData('text') || '';
    if (!/\r?\n/.test(text.trim())) return;
    e.preventDefault();
    const input = e.target;
    addDraftItems(Schedule.parseItems(input.value + text));
    input.value = '';
  }

  function onChecklistInput(e) {
    const li = e.target.closest('li[data-item]');
    const item = li && draftItems.find((i) => i.id === li.dataset.item);
    if (!item) return;
    if (e.target.dataset.field === 'text') item.text = e.target.value;
    if (e.target.dataset.field === 'done') {
      item.done = e.target.checked;
      li.classList.toggle('done', item.done);
      syncDoneWithItems();
      const done = draftItems.filter((i) => i.done).length;
      $('#itemsProgress').textContent = `${done}/${draftItems.length}`;
      $('#uncheckAllBtn').hidden = done === 0;
    }
  }

  function onChecklistClick(e) {
    const btn = e.target.closest('[data-remove-item]');
    if (!btn) return;
    const id = btn.closest('li').dataset.item;
    draftItems = draftItems.filter((i) => i.id !== id);
    renderDraftItems();
    $('#newItemInput').focus();
  }

  function uncheckAll() {
    draftItems.forEach((i) => (i.done = false));
    clearDoneCheckbox();
    renderDraftItems();
  }

  function openTaskDialog(id) {
    const form = $('#taskForm');
    const task = id ? data().tasks.find((t) => t.id === id) : null;
    editingTask = task;
    const values = task || {
      title: '', priority: 'media', dueDate: state.view === 'notes' ? '' : state.date, dueTime: '',
      projectId: null, notes: '', done: false,
    };
    $('#taskDialogTitle').textContent = task ? 'Editar tarefa' : 'Nova tarefa';
    form.title.value = values.title;
    form.priority.value = values.priority || 'media';
    form.dueDate.value = values.dueDate || '';
    form.dueTime.value = values.dueTime || '';
    fillProjectSelect(form.projectId, values.projectId, 'Sem projeto', { allowNew: true });
    form.notes.value = values.notes || '';
    form.done.checked = !!values.done;
    form.done.closest('label').hidden = !task;
    draftItems = (values.items || []).map((i) => ({ ...i }));
    $('#newItemInput').value = '';
    renderDraftItems();
    $('#taskDeleteBtn').hidden = !task;
    showError($('#taskError'), '');
    openModal($('#taskDialog'));
  }

  function submitTask(e) {
    e.preventDefault();
    const form = $('#taskForm');
    const err = $('#taskError');
    const title = form.title.value.trim();
    if (!title) return showError(err, 'Informe um título.');
    if (form.dueTime.value && !form.dueDate.value) return showError(err, 'Para definir a hora, informe também a data do prazo.');

    // Texto digitado e não confirmado com Enter também vira item.
    const pending = Schedule.parseItems($('#newItemInput').value);
    if (pending.length) addDraftItems(pending);
    const items = draftItems
      .map((i) => ({ id: i.id, text: i.text.trim(), done: !!i.done }))
      .filter((i) => i.text);

    const done = form.done.checked;
    const task = {
      ...(editingTask || { id: U.uid(), createdAt: Date.now() }),
      title,
      priority: form.priority.value || 'media',
      dueDate: form.dueDate.value || null,
      dueTime: form.dueTime.value || null,
      projectId: selectedProject(form.projectId),
      notes: form.notes.value.trim(),
      items,
      done,
      doneAt: done ? editingTask?.doneAt || Date.now() : null,
    };
    if (editingTask && (editingTask.dueDate !== task.dueDate || editingTask.dueTime !== task.dueTime)) {
      forgetNotified(task.id);
    }
    $('#taskDialog').close();
    saveAndRender('tasks', task);
    toast(editingTask ? 'Tarefa atualizada.' : 'Tarefa criada.');
  }

  async function deleteTask() {
    const task = editingTask;
    if (!task) return;
    const choice = await askChoice('Excluir tarefa', `Excluir "${task.title}"?`, [
      { label: 'Cancelar', value: '' },
      { label: 'Excluir', value: 'yes', kind: 'danger' },
    ]);
    if (!choice) return;
    $('#taskDialog').close();
    Store.remove('tasks', task.id);
    render();
    toast('Tarefa excluída.');
  }

  // ----- Escolha -----

  function askChoice(title, message, buttons) {
    const dialog = $('#choiceDialog');
    $('#choiceTitle').textContent = title;
    $('#choiceMessage').textContent = message;
    $('#choiceButtons').innerHTML = '<span class="spacer"></span>' + buttons
      .map((b) => `<button class="btn ${b.kind === 'danger' ? 'danger' : ''}" value="${esc(b.value)}">${esc(b.label)}</button>`)
      .join('');
    dialog.returnValue = '';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.showModal();
      dialog.querySelector('.btn.danger, .btn:last-child')?.focus();
    });
  }

  // ----- Configurações -----

  let draftProjects = [];

  function openSettings() {
    const form = $('#settingsForm');
    const s = settings();
    const hours = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
      .map((h) => `<option value="${h}">${U.pad(h)}:00</option>`).join('');
    form.dayStart.innerHTML = hours(0, 23);
    form.dayEnd.innerHTML = hours(1, 24);
    form.dayStart.value = s.dayStart;
    form.dayEnd.value = s.dayEnd;
    fillReminderSelect(form.defaultReminder, s.defaultReminder);
    form.showWeekend.checked = !!s.showWeekend;
    form.weekStart.value = String(s.weekStart ?? 0);
    draftProjects = data().projects.map((p) => ({ ...p }));
    renderProjectList();
    updateNotifyUI();
    $('#lastBackupInfo').textContent = s.lastBackup
      ? `Último backup: ${new Date(s.lastBackup).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`
      : 'Nenhum backup feito ainda.';
    showError($('#settingsError'), '');
    openModal($('#settingsDialog'));
  }

  function renderProjectList() {
    $('#projectList').innerHTML = draftProjects.length
      ? draftProjects.map((p) => `<li data-id="${esc(p.id)}">
          <input type="color" value="${esc(p.color)}" data-field="color" aria-label="Cor de ${esc(p.name)}">
          <input value="${esc(p.name)}" data-field="name" maxlength="60" aria-label="Nome do projeto">
          <button type="button" class="btn ghost small danger-text" data-remove-project>Remover</button>
        </li>`).join('')
      : '<li class="empty">Nenhum projeto ainda. Projetos ajudam a separar clientes ou frentes de trabalho.</li>';
  }

  function onProjectListInput(e) {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const p = draftProjects.find((x) => x.id === li.dataset.id);
    if (p && e.target.dataset.field) p[e.target.dataset.field] = e.target.value;
  }

  function onProjectListClick(e) {
    if (!e.target.closest('[data-remove-project]')) return;
    const id = e.target.closest('li').dataset.id;
    draftProjects = draftProjects.filter((p) => p.id !== id);
    renderProjectList();
  }

  function addProject() {
    const name = $('#newProjectName').value.trim();
    if (!name) return $('#newProjectName').focus();
    draftProjects.push({ id: U.uid(), name, color: $('#newProjectColor').value });
    $('#newProjectName').value = '';
    // Sugere uma cor diferente para o próximo projeto.
    $('#newProjectColor').value = nextProjectColor(draftProjects.length);
    renderProjectList();
    $('#newProjectName').focus();
  }

  function submitSettings(e) {
    e.preventDefault();
    const form = $('#settingsForm');
    const dayStart = Number(form.dayStart.value);
    const dayEnd = Number(form.dayEnd.value);
    if (dayEnd <= dayStart) return showError($('#settingsError'), 'O fim do expediente precisa ser depois do início.');
    if (draftProjects.some((p) => !p.name.trim())) return showError($('#settingsError'), 'Todo projeto precisa de um nome.');

    const keep = new Set(draftProjects.map((p) => p.id));
    data().projects.filter((p) => !keep.has(p.id)).forEach((p) => Store.removeProject(p.id));
    data().projects = draftProjects.map((p) => ({ ...p, name: p.name.trim() }));
    Store.setSettings({
      dayStart,
      dayEnd,
      defaultReminder: parseReminder(form.defaultReminder.value),
      showWeekend: form.showWeekend.checked,
      weekStart: Number(form.weekStart.value),
    });
    for (const pid of [...state.hidden]) if (pid && !keep.has(pid)) state.hidden.delete(pid);
    saveHidden();
    $('#settingsDialog').close();
    lastScrollKey = null;
    render();
    toast('Configurações salvas.');
  }

  // ----- Backup -----

  function downloadFile(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportNoteMarkdown() {
    flushNoteSave();
    const note = findNote(state.noteId);
    if (!note) return;
    const ev = note.eventId && data().events.find((e) => e.id === note.eventId);
    const images = await ImageStore.exportAll(ImageStore.idsIn(note.html)).catch(() => ({}));
    const md = Notes.noteToMarkdown(note, {
      images,
      project: projectOf(note.projectId)?.name,
      event: ev ? `${ev.title}, ${U.fromKey(note.eventDate).toLocaleDateString('pt-BR')} ${ev.start}–${ev.end}` : null,
    });
    const name = Notes.fileName(note.title);
    downloadFile(name, md, 'text/markdown;charset=utf-8');
    toast(`Arquivo salvo: ${name}`);
  }

  const allImageIds = () => data().notes.flatMap((n) => ImageStore.idsIn(n.html));

  async function exportBackup() {
    const images = await ImageStore.exportAll(allImageIds()).catch(() => ({}));
    downloadFile(`agenda-backup-${U.todayKey()}.json`, Store.exportJSON({ images }), 'application/json');
    Store.setSettings({ lastBackup: Date.now() });
    if ($('#settingsDialog').open) $('#lastBackupInfo').textContent = 'Último backup: agora.';
    render();
    toast('Backup exportado. Guarde o arquivo em um lugar seguro.');
  }

  async function importBackup(file) {
    let text;
    try {
      text = await file.text();
      Store.normalize(JSON.parse(text));
    } catch (_) {
      toast('Não foi possível ler este arquivo. Verifique se é um backup da agenda.', { kind: 'error' });
      return;
    }
    const choice = await askChoice('Importar backup', 'Todos os dados atuais serão substituídos pelos do arquivo. Deseja continuar?', [
      { label: 'Cancelar', value: '' },
      { label: 'Substituir dados', value: 'yes', kind: 'danger' },
    ]);
    if (!choice) return;
    Store.importJSON(text);
    try {
      await ImageStore.importAll(JSON.parse(text).images);
    } catch (err) {
      console.error(err);
      toast('Algumas imagens do backup não puderam ser restauradas.', { kind: 'error' });
    }
    state.hidden.clear();
    saveHidden();
    $('#settingsDialog').close();
    render();
    toast('Backup importado com sucesso.');
  }

  // ---------- Avisos ----------

  function toast(message, opts = {}) {
    const el = document.createElement('div');
    el.className = `toast ${opts.kind || ''}`;
    el.innerHTML = `<div class="toast-text">${opts.title ? `<strong>${esc(opts.title)}</strong>` : ''}<span>${esc(message)}</span></div>`;
    if (opts.action) {
      const btn = document.createElement('button');
      btn.className = 'btn small';
      btn.textContent = opts.action;
      btn.onclick = () => { opts.onAction(); el.remove(); };
      el.append(btn);
    }
    const close = document.createElement('button');
    close.className = 'icon-btn small';
    close.setAttribute('aria-label', 'Fechar aviso');
    close.textContent = '×';
    close.onclick = () => el.remove();
    el.append(close);
    $('#toasts').append(el);
    if (!opts.sticky) setTimeout(() => el.remove(), opts.action ? 7000 : 4000);
  }

  // ----- Notificações e lembretes -----

  const notifySupported = () => 'Notification' in window;

  function updateNotifyUI() {
    const banner = $('#notifyBanner');
    const dismissed = safeStorage(() => localStorage.getItem(NOTIFY_DISMISSED_KEY), null);
    banner.hidden = !(notifySupported() && Notification.permission === 'default' && !dismissed);

    const status = $('#notifyStatus');
    const btn = $('#settingsNotifyBtn');
    if (!notifySupported()) {
      status.textContent = 'Este navegador não permite notificações aqui. Os lembretes aparecem como avisos dentro da agenda, desde que ela esteja aberta.';
      btn.hidden = true;
    } else if (Notification.permission === 'granted') {
      status.textContent = 'Notificações ativadas. Mantenha a agenda aberta em uma aba (pode ser em segundo plano) para receber os lembretes.';
      btn.hidden = true;
    } else if (Notification.permission === 'denied') {
      status.textContent = 'As notificações foram bloqueadas. Para liberar, clique no cadeado ao lado do endereço do site e permita notificações. Enquanto isso, os lembretes aparecem dentro da agenda.';
      btn.hidden = true;
    } else {
      status.textContent = 'As notificações ainda não foram ativadas.';
      btn.hidden = false;
    }
  }

  async function requestNotify() {
    if (!notifySupported()) return;
    try {
      await Notification.requestPermission();
    } catch (_) { /* navegador antigo ou bloqueio */ }
    updateNotifyUI();
    if (Notification.permission === 'granted') toast('Notificações ativadas.');
  }

  function loadNotified() {
    return new Set(safeStorage(() => JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '[]'), []));
  }

  function saveNotified(set) {
    // Mantém só os registros recentes.
    const minDate = U.addDays(U.todayKey(), -2);
    const recent = [...set].filter((k) => (k.split('|')[1] || '') >= minDate);
    safeStorage(() => localStorage.setItem(NOTIFIED_KEY, JSON.stringify(recent)));
  }

  function forgetNotified(id) {
    const set = loadNotified();
    [...set].filter((k) => k.startsWith(`${id}|`)).forEach((k) => set.delete(k));
    saveNotified(set);
  }

  function notify(key, title, body, onClick) {
    toast(body, { title, sticky: true, kind: 'reminder' });
    if (notifySupported() && Notification.permission === 'granted') {
      try {
        const n = new Notification(title, { body, tag: key, requireInteraction: true });
        n.onclick = () => { window.focus(); onClick(); n.close(); };
      } catch (_) { /* alguns navegadores só notificam via service worker */ }
    }
  }

  function checkReminders() {
    const now = new Date();
    const today = U.todayKey();
    const notified = loadNotified();
    let changed = false;

    // Compromissos de hoje e amanhã (lembretes de até 1 dia antes).
    for (const o of Schedule.occurrencesBetween(data().events, today, U.addDays(today, 1))) {
      const reminder = o.event.reminder;
      if (o.done || reminder === null || reminder === undefined || notified.has(o.key)) continue;
      const start = U.dateTime(o.date, o.start);
      const fireAt = start.getTime() - reminder * 60000;
      if (now.getTime() >= fireAt && now.getTime() < start.getTime() + 60000) {
        const mins = Math.round((start - now) / 60000);
        const when = mins <= 0 ? 'Começando agora' : mins < 60 ? `Em ${mins} min` : `${U.relativeDay(o.date)} às ${o.start}`;
        const place = o.event.location ? ` · ${o.event.location}` : '';
        notify(o.key, o.event.title, `${when} (${o.start}–${o.end})${place}`, () => goto('day', o.date));
        notified.add(o.key);
        changed = true;
      }
    }

    // Tarefas com hora de prazo: aviso com a antecedência padrão.
    const lead = settings().defaultReminder ?? 15;
    for (const t of data().tasks) {
      if (t.done || !t.dueDate || !t.dueTime) continue;
      const key = `${t.id}|${t.dueDate}`;
      if (notified.has(key)) continue;
      const due = U.dateTime(t.dueDate, t.dueTime).getTime();
      if (now.getTime() >= due - lead * 60000 && now.getTime() < due + 60000) {
        notify(key, `Prazo: ${t.title}`, `Tarefa com prazo ${U.relativeDay(t.dueDate).toLowerCase()} às ${t.dueTime}`, () => goto('day', U.todayKey()));
        notified.add(key);
        changed = true;
      }
    }
    if (changed) saveNotified(notified);
  }

  // ----- Versão nova publicada -----

  let updateOffered = false;

  // Com a agenda aberta o dia todo, avisa quando há uma versão nova (sem recarregar sozinho,
  // para não perder algo que esteja sendo digitado).
  async function checkForUpdate() {
    if (updateOffered || location.protocol === 'file:') return;
    try {
      const res = await fetch('version.json', { cache: 'no-store' });
      const latest = String((await res.json()).version);
      const current = document.querySelector('meta[name="app-version"]')?.content;
      if (!current || latest === current) return;
      updateOffered = true;
      toast('Uma versão nova da agenda está disponível.', {
        title: 'Atualização',
        sticky: true,
        action: 'Atualizar',
        onAction: () => location.replace(`${location.pathname}?v=${encodeURIComponent(latest)}${location.hash}`),
      });
    } catch (_) { /* sem internet: tenta de novo depois */ }
  }

  // Atualiza a tela a cada minuto (linha do "agora", atrasos) sem atrapalhar a digitação.
  function tick() {
    checkReminders();
    const minute = U.nowTime();
    if (minute === lastMinute) return;
    lastMinute = minute;
    const typing = document.activeElement?.closest('#app input, #app select, #app textarea, #app [contenteditable]');
    if (!typing && state.view !== 'notes' && $('#popover').hidden && $('#createMenu').hidden && $('#dayZoom').hidden) render();
    else updateTitle();
  }

  // ---------- Atalhos de teclado ----------

  function onKey(e) {
    if (e.key === 'Escape' && !$('#dayZoom').hidden && $('#popover').hidden) { closeDayZoom(); return; }
    if (e.key === 'Escape' && (!$('#popover').hidden || !$('#createMenu').hidden)) {
      closePopover();
      toggleCreateMenu(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    if (e.target.closest('input, select, textarea, [contenteditable]')) return;
    const actions = {
      c: () => openEventDialog(null, state.date),
      n: () => openTaskDialog(null),
      t: () => goto(state.view, U.todayKey()),
      d: () => goto('day'),
      s: () => goto('week'),
      m: () => goto('month'),
      a: () => goto('notes'),
      ArrowLeft: () => navigate(-1),
      ArrowRight: () => navigate(1),
    };
    const fn = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (fn) { e.preventDefault(); fn(); }
  }

  // ---------- Inicialização ----------

  function init() {
    state.hidden = new Set(safeStorage(() => JSON.parse(localStorage.getItem(HIDDEN_PROJECTS_KEY) || '[]'), []));
    state.layout = { ...state.layout, ...safeStorage(() => JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}'), {}) };
    // Imagens de anotações já excluídas não ocupam espaço.
    if (!Store.loadFailed) ImageStore.cleanup(allImageIds()).catch(() => {});
    $$('.view-tabs [data-view]').forEach((b) => b.addEventListener('click', () => goto(b.dataset.view)));
    $('#prevBtn').addEventListener('click', () => navigate(-1));
    $('#nextBtn').addEventListener('click', () => navigate(1));
    $('#todayBtn').addEventListener('click', () => goto(state.view, U.todayKey()));
    $('#settingsBtn').addEventListener('click', openSettings);
    $('#sidebarToggle').addEventListener('click', () => {
      state.layout.sidebar = !state.layout.sidebar;
      saveLayout();
      render();
    });
    $('#panelToggle').addEventListener('click', () => {
      state.layout.panel = !state.layout.panel;
      saveLayout();
      render();
    });
    $('#createBtn').addEventListener('click', () => toggleCreateMenu());
    $('#ctaNewEvent').addEventListener('click', () => (state.view === 'notes' ? newNote() : openEventDialog(null, state.date)));
    $('#createMenu').addEventListener('click', (e) => {
      const kind = e.target.closest('[data-create]')?.dataset.create;
      if (!kind) return;
      toggleCreateMenu(false);
      if (kind === 'event') openEventDialog(null, state.date);
      else if (kind === 'task') openTaskDialog(null);
      else newNote();
    });
    $('#popover').addEventListener('click', onPopoverClick);
    $('#popover').addEventListener('submit', onQuickCreateSubmit);
    document.addEventListener('mousedown', (e) => {
      if (!$('#popover').hidden && !e.target.closest('#popover, .event-block, [data-action="open-event"]')) closePopover();
      if (!$('#createMenu').hidden && !e.target.closest('.create-wrap')) toggleCreateMenu(false);
    });
    window.addEventListener('resize', closePopover);
    bindDayZoom();

    const app = $('#app');
    app.addEventListener('click', onViewClick);
    app.addEventListener('submit', onViewSubmit);
    app.addEventListener('dblclick', (e) => {
      const block = e.target.closest('.event-block');
      if (block && !e.target.closest('.ev-check')) { closePopover(); openEventDialog(block.dataset.id, block.dataset.date); }
    });

    const view = $('#view');
    view.addEventListener('input', (e) => {
      if (e.target.id === 'noteSearch') { state.noteQuery = e.target.value; refreshNotesList(); }
      else if (e.target.id === 'noteTitle' || e.target.id === 'noteBody') scheduleNoteSave();
    });
    view.addEventListener('change', (e) => {
      if (e.target.id === 'noteProject' && e.target.value !== NEW_PROJECT) { scheduleNoteSave(); flushNoteSave(); }
    });
    view.addEventListener('mousedown', (e) => {
      // Mantém a seleção do texto ao clicar na barra de formatação.
      if (e.target.closest('[data-cmd]')) e.preventDefault();
    });
    view.addEventListener('click', (e) => {
      const tool = e.target.closest('[data-cmd]');
      if (tool) applyNoteCommand(tool.dataset.cmd);
      else if (e.target.closest('#noteBody')) onNoteBodyClick(e);
    });
    view.addEventListener('keydown', (e) => {
      if (e.target.id === 'noteBody') onNoteBodyKey(e);
      if (e.target.id === 'noteTitle' && e.key === 'Enter') { e.preventDefault(); $('#noteBody').focus(); }
    });
    view.addEventListener('paste', (e) => { if (e.target.closest('#noteBody')) onNoteBodyPaste(e); });
    view.addEventListener('drop', (e) => { if (e.target.closest('#noteBody')) onNoteBodyDrop(e); });
    view.addEventListener('change', (e) => { if (e.target.id === 'noteImageInput') onImageInputChange(e); });
    window.addEventListener('beforeunload', flushNoteSave);
    document.addEventListener('selectionchange', () => { if (state.view === 'notes') updateTableTools(); });
    app.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) {
        e.preventDefault();
        e.target.click();
      }
    });

    // Fechar diálogos: botões "×"/Cancelar e clique fora da janela.
    $$('dialog.modal').forEach((dialog) => {
      dialog.addEventListener('click', (e) => {
        if (e.target.closest('[data-close]') || e.target === dialog) dialog.close();
      });
      dialog.addEventListener('close', closeProjectCreator);
    });
    document.addEventListener('change', onProjectSelectChange);

    const eventForm = $('#eventForm');
    eventForm.addEventListener('submit', submitEvent);
    eventForm.repeat.addEventListener('change', updateEventFormState);
    eventForm.date.addEventListener('change', updateEventFormState);
    for (const name of ['monthlyBy', 'monthlyNth', 'monthlyWeekday', 'monthlyDay']) {
      eventForm[name].addEventListener('change', updateEventFormState);
    }
    eventForm.location.addEventListener('input', updateEventFormState);
    eventForm.start.addEventListener('change', () => {
      // Mantém a duração ao mudar o início.
      const prevDur = eventForm.dataset.dur ? Number(eventForm.dataset.dur) : 60;
      if (eventForm.start.value) {
        eventForm.end.value = U.fromMin(Math.min(U.toMin(eventForm.start.value) + prevDur, 23 * 60 + 59));
      }
    });
    eventForm.start.addEventListener('focus', () => {
      if (eventForm.start.value && eventForm.end.value) {
        eventForm.dataset.dur = Math.max(U.toMin(eventForm.end.value) - U.toMin(eventForm.start.value), 15);
      }
    });
    $('#eventDeleteBtn').addEventListener('click', () => deleteEvent());
    $('#eventNotesBtn').addEventListener('click', () => openMeetingNotes());

    $('#taskForm').addEventListener('submit', submitTask);
    $('#taskDeleteBtn').addEventListener('click', deleteTask);
    $('#newItemInput').addEventListener('keydown', onNewItemKey);
    $('#newItemInput').addEventListener('paste', onNewItemPaste);
    $('#checklistEdit').addEventListener('input', onChecklistInput);
    $('#checklistEdit').addEventListener('change', onChecklistInput);
    $('#checklistEdit').addEventListener('click', onChecklistClick);
    $('#checklistEdit').addEventListener('keydown', (e) => {
      // Enter num item existente não envia o formulário; vai para o campo de novo item.
      if (e.key === 'Enter' && e.target.dataset.field === 'text') { e.preventDefault(); $('#newItemInput').focus(); }
    });
    $('#uncheckAllBtn').addEventListener('click', uncheckAll);

    $('#settingsForm').addEventListener('submit', submitSettings);
    $('#projectList').addEventListener('input', onProjectListInput);
    $('#projectList').addEventListener('click', onProjectListClick);
    $('#addProjectBtn').addEventListener('click', addProject);
    $('#newProjectName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addProject(); } });
    $('#exportBtn').addEventListener('click', exportBackup);
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) importBackup(file);
    });

    $('#enableNotifyBtn').addEventListener('click', requestNotify);
    $('#settingsNotifyBtn').addEventListener('click', requestNotify);
    $('#dismissNotifyBtn').addEventListener('click', () => {
      safeStorage(() => localStorage.setItem(NOTIFY_DISMISSED_KEY, '1'));
      updateNotifyUI();
    });
    $('#testNotifyBtn').addEventListener('click', () =>
      notify(`teste|${U.todayKey()}`, 'Teste de lembrete', 'É assim que os lembretes vão aparecer.', () => {}));

    Store.onSave((ok) => {
      const status = $('#saveStatus');
      status.classList.toggle('alerta', !ok);
      status.querySelector('span').textContent = ok ? `Salvo às ${U.nowTime()}` : 'Não foi possível salvar';
      if (!ok) toast('Não foi possível salvar. O armazenamento do navegador pode estar cheio ou bloqueado.', { kind: 'error', sticky: true });
    });

    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { tick(); checkForUpdate(); }
    });

    render();
    updateNotifyUI();
    checkReminders();
    setInterval(tick, 20000);
    setInterval(checkForUpdate, 30 * 60000);
  }

  init();
})();
