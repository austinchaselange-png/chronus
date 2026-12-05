'use strict';
// Things 3 for a ChatGPT dot: things.md and the Chrono.exe --things commands (things-link.js),
// run against a fake Things engine in place of the Rust commands.
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, functionSource } = require('./source.cjs');
const Core = require('../ui/core.js');
const Link = require('../ui/things-link.js');
const Assistant = require('../ui/assistant-link.js');

const today = '2026-12-04'; // a Friday
const now = new Date(2026, 11, 4, 18, 10);
const item = (id, title, extra = {}) => ({
  id,
  rev: 3,
  title,
  done: false,
  evening: false,
  startDate: null,
  deadline: null,
  reminder: null,
  context: null,
  projectId: null,
  tags: [],
  checklistDone: 0,
  checklistTotal: 0,
  checklist: [],
  hasNotes: false,
  notes: '',
  notesTruncated: false,
  repeats: false,
  dueOnly: false,
  ...extra,
});
const sampleView = () => ({
  status: {
    connected: true,
    email: 'me@example.com',
    lastSyncAt: new Date(2026, 11, 4, 18, 2).getTime(),
    lastError: null,
    canWrite: true,
  },
  today,
  day: [
    item('Aq7xKp2mZ9wQe4rT1yU3iO', 'Buy milk', {
      context: 'Errands',
      deadline: '2026-12-02',
      tags: ['home'],
      checklistDone: 1,
      checklistTotal: 2,
      checklist: [
        { id: 'c1', rev: 1, title: '2%', done: true },
        { id: 'c2', rev: 1, title: 'Oat', done: false },
      ],
      notes: 'From the corner shop',
    }),
    item('Bz3', 'Call Sam', { done: true, reminder: '15:30' }),
  ],
  evening: [item('Cc9pLm', 'Read chapter 4', { deadline: today, dueOnly: true })],
  upcoming: [
    { date: '2026-12-07', items: [item('Dd1xyzQ', 'Lab report', { notes: 'x'.repeat(20), notesTruncated: true })] },
    { date: '2026-12-08', items: [] },
  ],
  later: 3,
  inbox: [item('Ee5', 'Idea: new app'), item('Ee6', 'Idea: bike')],
  projects: [{ id: 'p1', title: 'Thesis', area: 'School' }],
});

/** A fake of the Rust Things commands: keeps a view and records each call. */
function fakeThings(view = sampleView()) {
  const calls = [];
  const all = () => [...view.day, ...view.evening, ...view.upcoming.flatMap(d => d.items), ...view.inbox];
  const find = id => all().find(i => i.id === id);
  const call = async (command, args = {}) => {
    calls.push([command, args]);
    const it = args.id && find(args.id);
    if (args.baseRev !== undefined && it && args.baseRev !== it.rev)
      throw { code: 'conflict', message: 'It changed in Things meanwhile.' };
    switch (command) {
      case 'things_view':
      case 'things_refresh':
        break;
      case 'things_create': {
        const created = item(`New${calls.length}xx`, args.title, { notes: args.notes || '' });
        if (args.when === 'today') view.day.push(created);
        else if (args.when === 'inbox') view.inbox.push(created);
        break;
      }
      case 'things_set_done':
        it.done = args.done;
        it.rev++;
        break;
      case 'things_set_canceled':
        view.day = view.day.filter(i => i !== it);
        break;
      case 'things_schedule':
        it.rev++;
        break;
      case 'things_update':
        if (args.title !== undefined) it.title = args.title;
        if (args.notes !== undefined) it.notes = args.notes;
        if (args.deadline !== undefined) it.deadline = args.deadline;
        it.rev++;
        break;
      case 'things_add_checklist':
        find(args.taskId).checklistTotal++;
        break;
      default:
        throw new Error(`unexpected ${command}`);
    }
    return JSON.parse(JSON.stringify(view));
  };
  return { call, calls, view };
}

test('commands parse into what the engine takes', () => {
  assert.deepEqual(Link.parseCommand('add Buy milk', today), {
    verb: 'add',
    title: 'Buy milk',
    when: 'inbox',
    deadline: undefined,
    notes: null,
  });
  assert.deepEqual(Link.parseCommand('ADD Buy milk | when Today | deadline fri | notes 2% milk', today), {
    verb: 'add',
    title: 'Buy milk',
    when: 'today',
    deadline: '2026-12-11',
    notes: '2% milk',
  });
  assert.deepEqual(Link.parseCommand('when Aq7x tomorrow', today), { verb: 'when', id: 'Aq7x', when: 'tomorrow' });
  assert.deepEqual(Link.parseCommand('when Aq7x tonight', today), { verb: 'when', id: 'Aq7x', when: 'evening' });
  assert.deepEqual(Link.parseCommand('when Aq7x mon', today), { verb: 'when', id: 'Aq7x', when: '2026-12-07' });
  assert.deepEqual(Link.parseCommand('deadline Aq7x none', today), { verb: 'deadline', id: 'Aq7x', deadline: null });
  assert.deepEqual(Link.parseCommand('note Aq7x  Get two ', today), { verb: 'note', id: 'Aq7x', text: 'Get two' });
  assert.deepEqual(Link.parseCommand('refresh', today), { verb: 'refresh' });
  assert.match(Link.parseCommand('delete Aq7x', today).error, /Unknown command "delete"/);
  assert.match(Link.parseCommand('add', today).error, /Add what\?/);
  assert.match(Link.parseCommand('add Milk | when someday soon', today).error, /Unknown day "someday soon"/);
  assert.match(Link.parseCommand('add Milk | colour red', today).error, /Unknown option "colour"/);
  assert.match(Link.parseCommand('done', today).error, /done which to-do\?/);
  assert.match(Link.parseCommand('rename Aq7x', today).error, /needs text after the id/);
  assert.match(Link.parseCommand('deadline Aq7x soon', today).error, /Unknown deadline "soon"/);
});

test('a to-do is found by its id or a unique start of it', () => {
  const view = sampleView();
  assert.equal(Link.findItem(view, 'Aq7xKp2mZ9wQe4rT1yU3iO').item.title, 'Buy milk');
  assert.equal(Link.findItem(view, 'Aq7x').item.title, 'Buy milk');
  assert.equal(Link.findItem(view, 'Dd1x').list, 'Mon Dec 7');
  assert.match(Link.findItem(view, 'Ee').error, /No to-do/, 'under 4 characters is not enough');
  view.inbox.push(item('Ee5bQ1', 'Another'), item('Ee5bQ2', 'And another'));
  assert.match(Link.findItem(view, 'Ee5b').error, /^More than one to-do starts with "Ee5b"/);
  assert.equal(Link.findItem(view, 'Ee5').item.title, 'Idea: new app', 'an exact id wins over ids it starts');
});

test('things.md lists Today, This Evening, Upcoming, the Inbox and projects, with ids', () => {
  const md = Link.thingsMarkdown(sampleView(), { Core, now });
  assert.match(
    md,
    /^# Things\n\nWritten Fri Dec 4 2026, 6:10 PM\. From Things Cloud as Chronus last synced it \(6:02 PM\)/,
  );
  assert.match(
    md,
    /## Today, Fri Dec 4\n- \[ \] Buy milk · Errands · overdue: deadline Wed Dec 2 · #home · checklist 1\/2 · id `Aq7xKp2mZ9wQe4rT1yU3iO`\n {2}Notes: From the corner shop\n {2}- \[x\] 2%\n {2}- \[ \] Oat\n- \[x\] Call Sam · reminder 3:30 PM · id `Bz3`/,
  );
  assert.match(
    md,
    /## This Evening\n- \[ \] Read chapter 4 · deadline today · in Today for its deadline · id `Cc9pLm`/,
  );
  assert.match(
    md,
    /## Upcoming\n### Mon Dec 7\n- \[ \] Lab report · id `Dd1xyzQ`\n {2}Notes: x{20} \(cut short\)\n\(3 more scheduled further out\.\)/,
  );
  assert.doesNotMatch(md, /Tue Dec 8/, 'a day with nothing in it is left out');
  assert.match(md, /## Inbox\n- \[ \] Idea: new app · id `Ee5`\n- \[ \] Idea: bike · id `Ee6`/);
  assert.match(md, /## Projects\n- Thesis \(School\)\n$/);
  assert.doesNotMatch(md, /me@example\.com/, 'no account email');
  const off = Link.thingsMarkdown({ status: { connected: false } }, { Core, now });
  assert.match(off, /Things isn't connected in Chronus/);
});

test('each command calls the engine with the to-do and its revision, and says what changed', async () => {
  const run = async (text, fake = fakeThings()) => ({
    ...(await Link.execute(text, { call: fake.call, today })),
    fake,
  });
  let r = await run('add Buy bread | when today | deadline mon | notes Rye');
  assert.equal(r.message, 'Added "Buy bread" to Today (id New2xx), deadline Mon Dec 7.');
  assert.deepEqual(
    r.fake.calls.slice(1).map(c => c[0]),
    ['things_create', 'things_update'],
  );
  assert.deepEqual(r.fake.calls[1][1], { title: 'Buy bread', evening: false, when: 'today', notes: 'Rye' });
  assert.deepEqual(r.fake.calls[2][1], { id: 'New2xx', baseRev: 3, deadline: '2026-12-07' });

  r = await run('add Someday trip | when someday | deadline fri');
  assert.match(r.message, /^Added "Someday trip" to Someday; the deadline wasn't set/);

  r = await run('done Aq7x');
  assert.equal(r.message, 'Done: "Buy milk".');
  assert.deepEqual(r.fake.calls[1], ['things_set_done', { id: 'Aq7xKp2mZ9wQe4rT1yU3iO', baseRev: 3, done: true }]);
  assert.equal((await run('reopen Bz3')).message, 'Reopened: "Call Sam".');
  assert.equal((await run('cancel Ee6')).message, 'Canceled: "Idea: bike".');
  assert.equal((await run('when Ee5 tomorrow')).message, 'Moved "Idea: new app" to tomorrow.');
  assert.equal((await run('when Ee5 2026-12-09')).message, 'Moved "Idea: new app" to Wed Dec 9.');
  assert.equal((await run('when Ee5 evening')).message, 'Moved "Idea: new app" to This Evening.');
  assert.equal((await run('deadline Ee5 none')).message, 'Removed the deadline from "Idea: new app".');
  assert.equal((await run('rename Ee5 App idea')).message, 'Renamed "Idea: new app" to "App idea".');

  r = await run('note Aq7x Get two');
  assert.equal(r.message, 'Added a note to "Buy milk".');
  assert.equal(r.fake.calls[1][1].notes, 'From the corner shop\nGet two', 'added to the notes, not in place of them');
  assert.match((await run('note Dd1x More')).message, /^Not done: "Lab report" has notes too long to change here/);
  assert.equal((await run('checklist Aq7x Skim')).message, 'Added "Skim" to the checklist of "Buy milk".');
  assert.equal((await run('refresh')).message, 'Refreshed: 6 to-dos in Today, Upcoming and the Inbox.');
});

test('nothing changes when Things is not connected, read-only, or the to-do changed meanwhile', async () => {
  const offline = fakeThings({ ...sampleView(), status: { connected: false } });
  assert.match(
    (await Link.execute('done Aq7x', { call: offline.call, today })).message,
    /^Not done: Things isn't connected/,
  );
  assert.equal(offline.calls.length, 1);
  const readOnly = fakeThings({ ...sampleView(), status: { ...sampleView().status, canWrite: false } });
  assert.match(
    (await Link.execute('done Aq7x', { call: readOnly.call, today })).message,
    /^Not done: Chronus can read this Things account but not change it/,
  );
  assert.equal(readOnly.calls.length, 1);
  // The engine refuses a stale revision; the dot is told why.
  const fake = fakeThings();
  const stale = async (command, args) =>
    command === 'things_view'
      ? { ...(await fake.call(command, args)), day: [{ ...sampleView().day[0], rev: 1 }] }
      : fake.call(command, args);
  assert.equal(
    (await Link.execute('done Aq7x', { call: stale, today })).message,
    'Not done: It changed in Things meanwhile.',
  );
  assert.match(
    (await Link.execute('done Zz99', { call: fake.call, today })).message,
    /^Not done: No to-do with id "Zz99"/,
  );
});

test('receipts, the guide and the wiring', () => {
  assert.equal(
    Link.receiptLine('done Aq7x', 'Done: "Buy milk".', { Core, now }),
    '2026-12-04 6:10 PM · things "done Aq7x" · Done: "Buy milk".',
  );
  assert.equal(
    Link.receiptLine('done Aq7x', 'Done: "Buy milk".', { Core, now, id: 'q9' }),
    '2026-12-04 6:10 PM · [q9] · things "done Aq7x" · Done: "Buy milk".',
  );
  const guide = Assistant.readmeMarkdown({ exe: 'C:\\Apps\\Chrono.exe' });
  assert.match(guide, /## Things 3[\s\S]*C:\\Apps\\Chrono\.exe --things "<command>" --id <request id>/);
  // Every command the guide shows parses.
  const shown = [
    ...guide
      .split('## Things 3')[1]
      .split('\n## ')[0]
      .matchAll(/`((?:add|done|reopen|cancel|when|deadline|rename|note|checklist) [^`]+|refresh)`/g),
  ].map(m => m[1].replace(/<id>/, 'Aq7x'));
  assert.ok(shown.length >= 9, shown.join(' / '));
  for (const text of shown)
    assert.ok(!Link.parseCommand(text, today).error, `${text}: ${Link.parseCommand(text, today).error}`);
  assert.match(
    Assistant.instructionsText({ folder: 'F', exe: 'C:\\Apps\\Chrono.exe' }),
    /F\\things\.md[\s\S]*--things "add Buy milk \| when today"/,
  );
  assert.match(
    functionSource(read('automation.js'), 'take'),
    /request\?\.kind === 'things'[\s\S]*ChronoThingsLink\?\.run/,
  );
  assert.match(
    read('index.html'),
    /assistant-link\.js"><\/script>\s*<script src="things-link\.js"><\/script>\s*<script src="automation\.js">/,
  );
  assert.match(read('things-panel.js'), /addEventListener\('chrono:things-changed'/);
  assert.match(read('../src-tauri/src/commands/app.rs'), /"summary\.md" \| "README\.md" \| "things\.md"/);
});
