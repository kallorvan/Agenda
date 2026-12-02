// Testes da lógica da agenda. Rode com: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../js/utils.js');
const S = require('../js/schedule.js');

const ev = (o) => ({ id: 'e', title: 'x', date: '2026-10-01', start: '09:00', end: '10:00', repeat: { type: 'none' }, ...o });

test('compromisso único acontece só na data', () => {
  assert.equal(S.occursOn(ev(), '2026-10-01'), true);
  assert.equal(S.occursOn(ev(), '2026-10-02'), false);
});

test('repetição diária respeita início, fim e exceções', () => {
  const e = ev({ repeat: { type: 'daily', until: '2026-10-05' }, exceptions: ['2026-10-03'] });
  assert.equal(S.occursOn(e, '2026-09-30'), false);
  assert.equal(S.occursOn(e, '2026-10-02'), true);
  assert.equal(S.occursOn(e, '2026-10-03'), false);
  assert.equal(S.occursOn(e, '2026-10-05'), true);
  assert.equal(S.occursOn(e, '2026-10-06'), false);
});

test('repetição semanal nos dias escolhidos', () => {
  // 2026-10-01 é quinta-feira; repete seg (1) e qua (3)
  const e = ev({ repeat: { type: 'weekly', days: [1, 3] } });
  const dates = S.occurrencesBetween([e], '2026-10-01', '2026-10-14').map((o) => o.date);
  assert.deepEqual(dates, ['2026-10-05', '2026-10-07', '2026-10-12', '2026-10-14']);
});

test('repetição mensal pula meses sem o dia', () => {
  const e = ev({ date: '2026-01-31', repeat: { type: 'monthly' } });
  const dates = S.occurrencesBetween([e], '2026-01-01', '2026-05-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-01-31', '2026-03-31', '2026-05-31']);
});

test('situação das tarefas', () => {
  const now = new Date(2026, 9, 2, 14, 30);
  assert.equal(S.taskStatus({ done: true }, now), 'done');
  assert.equal(S.taskStatus({}, now), 'nodate');
  assert.equal(S.taskStatus({ dueDate: '2026-10-01' }, now), 'overdue');
  assert.equal(S.taskStatus({ dueDate: '2026-10-02' }, now), 'today');
  assert.equal(S.taskStatus({ dueDate: '2026-10-02', dueTime: '14:00' }, now), 'overdue');
  assert.equal(S.taskStatus({ dueDate: '2026-10-02', dueTime: '15:00' }, now), 'today');
  assert.equal(S.taskStatus({ dueDate: '2026-10-03' }, now), 'future');
});

test('ordem: atrasadas, prioridade, prazo', () => {
  const now = new Date(2026, 9, 2, 12, 0);
  const tasks = [
    { id: 'baixa-hoje', priority: 'baixa', dueDate: '2026-10-02' },
    { id: 'alta-sem', priority: 'alta' },
    { id: 'media-atrasada', priority: 'media', dueDate: '2026-09-30' },
    { id: 'alta-hoje', priority: 'alta', dueDate: '2026-10-02' },
  ];
  assert.deepEqual(S.sortTasks(tasks, now).map((t) => t.id), ['media-atrasada', 'alta-hoje', 'alta-sem', 'baixa-hoje']);
});

test('compromissos sobrepostos ficam lado a lado', () => {
  const occ = (start, end) => ({ start, end, event: {} });
  const out = S.layout([occ('09:00', '10:00'), occ('09:30', '10:30'), occ('11:00', '12:00')]);
  assert.deepEqual(out.map((o) => [o.col, o.cols]), [[0, 2], [1, 2], [0, 1]]);
});

test('semana começa na segunda', () => {
  assert.equal(U.weekStart('2026-10-04'), '2026-09-28'); // domingo
  assert.equal(U.weekStart('2026-10-05'), '2026-10-05'); // segunda
});

test('progresso da lista de itens', () => {
  assert.deepEqual(S.itemProgress({}), { done: 0, total: 0 });
  assert.deepEqual(S.itemProgress({ items: [{ done: true }, { done: false }, { done: true }] }), { done: 2, total: 3 });
});

test('lista colada vira itens, sem marcadores', () => {
  const text = 'Arroz\r\n- Feijão\n\n* Café\n• Leite\n1. Pão\n2) Ovos\n[ ] Sabão\n[x] Açúcar\n   ';
  assert.deepEqual(S.parseItems(text), ['Arroz', 'Feijão', 'Café', 'Leite', 'Pão', 'Ovos', 'Sabão', 'Açúcar']);
});

test('números no início do item são mantidos quando não são marcador', () => {
  assert.deepEqual(S.parseItems('1.5 kg de arroz\n2 pacotes de café'), ['1.5 kg de arroz', '2 pacotes de café']);
});

test('ocorrência concluída é marcada só na data certa', () => {
  const e = ev({ repeat: { type: 'daily' }, completed: ['2026-10-02'] });
  const occ = S.occurrencesBetween([e], '2026-10-01', '2026-10-03');
  assert.deepEqual(occ.map((o) => [o.date, o.done]), [['2026-10-01', false], ['2026-10-02', true], ['2026-10-03', false]]);
});

test('compromissos não concluídos: só os que já terminaram, depois do cadastro', () => {
  const now = new Date(2026, 9, 13, 12, 0); // 13/10 12:00
  const created = new Date(2026, 9, 10, 8, 0).getTime(); // cadastrado em 10/10
  const daily = ev({ id: 'd', date: '2026-10-01', start: '09:00', end: '10:00', repeat: { type: 'daily' },
    createdAt: created, completed: ['2026-10-11'], dismissed: ['2026-10-12'] });
  const later = ev({ id: 'l', date: '2026-10-13', start: '15:00', end: '16:00', createdAt: created });
  const missed = S.missedOccurrences([daily, later], now, 7).map((o) => o.date);
  // 10/10 (cadastro) e 13/10 (já terminou às 10h); 11 concluído, 12 ignorado; antes de 10/10 não conta
  assert.deepEqual(missed, ['2026-10-13', '2026-10-10']);
  assert.equal(S.missedOccurrences([later], now, 7).length, 0, 'ainda não aconteceu');
});

test('compromisso único cadastrado com data passada gera aviso', () => {
  const now = new Date(2026, 9, 13, 12, 0); // cadastrado e consultado em 13/10
  const single = ev({ id: 's', date: '2026-10-10', start: '09:00', end: '10:00', createdAt: now.getTime() });
  assert.deepEqual(S.missedOccurrences([single], now, 7).map((o) => o.date), ['2026-10-10']);
  // mais antigo que 7 dias não aparece
  const old = ev({ id: 'o', date: '2026-10-01', start: '09:00', end: '10:00', createdAt: now.getTime() });
  assert.equal(S.missedOccurrences([old], now, 7).length, 0);
});

test('semana pode começar no domingo', () => {
  assert.equal(U.weekStart('2026-10-15', 0), '2026-10-11'); // quinta -> domingo anterior
  assert.equal(U.weekStart('2026-10-11', 0), '2026-10-11'); // domingo -> ele mesmo
  assert.equal(U.weekStart('2026-10-17', 0), '2026-10-11'); // sábado -> domingo anterior
});

test('mensal no mesmo dia da semana (1ª segunda-feira)', () => {
  const e = ev({ date: '2026-11-02', repeat: { type: 'monthly', monthlyBy: 'weekday' } }); // 1ª segunda
  const dates = S.occurrencesBetween([e], '2026-11-01', '2027-02-28').map((o) => o.date);
  assert.deepEqual(dates, ['2026-11-02', '2026-12-07', '2027-01-04', '2027-02-01']);
});

test('mensal na última sexta-feira do mês', () => {
  const e = ev({ date: '2026-10-30', repeat: { type: 'monthly', monthlyBy: 'lastWeekday' } });
  const dates = S.occurrencesBetween([e], '2026-10-01', '2027-01-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-10-30', '2026-11-27', '2026-12-25', '2027-01-29']);
});

test('mensal sem forma escolhida continua no mesmo dia do mês', () => {
  const e = ev({ date: '2026-11-02', repeat: { type: 'monthly' } });
  const dates = S.occurrencesBetween([e], '2026-11-01', '2026-12-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-11-02', '2026-12-02']);
});

test('mensal num dia da semana escolhido, diferente do dia de início', () => {
  // começa em 01/11 (domingo), regra: toda 2ª quarta-feira
  const e = ev({ date: '2026-11-01', repeat: { type: 'monthly', monthlyBy: 'weekday', nth: 2, weekday: 3 } });
  const dates = S.occurrencesBetween([e], '2026-11-01', '2027-01-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-11-11', '2026-12-09', '2027-01-13']);
});

test('mensal: última segunda-feira escolhida', () => {
  const e = ev({ date: '2026-11-01', repeat: { type: 'monthly', monthlyBy: 'weekday', nth: -1, weekday: 1 } });
  const dates = S.occurrencesBetween([e], '2026-11-01', '2027-01-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-11-30', '2026-12-28', '2027-01-25']);
});

test('repetição mensal num dia escolhido de 1 a 31', () => {
  const e = ev({ date: '2026-11-02', repeat: { type: 'monthly', monthlyBy: 'day', day: 15 } });
  const dates = S.occurrencesBetween([e], '2026-11-01', '2027-01-31').map((o) => o.date);
  assert.deepEqual(dates, ['2026-11-15', '2026-12-15', '2027-01-15']);
});

test('dia 31 cai no último dia dos meses mais curtos', () => {
  const e = ev({ date: '2027-01-05', repeat: { type: 'monthly', monthlyBy: 'day', day: 31 } });
  const dates = S.occurrencesBetween([e], '2027-01-01', '2027-04-30').map((o) => o.date);
  assert.deepEqual(dates, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
});
