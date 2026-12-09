import { nodeSites } from '../nodes.mjs';
import { onPages, sitePath } from '../app-endpoints.mjs';

const result = document.getElementById('result');
const list = document.getElementById('checks');
let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const buttonText = (doc, label) => [...doc.querySelectorAll('button')].find(item => item.textContent.trim() === label);

function setValue(win, element, value, type = 'input') {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
  element.dispatchEvent(new win.Event(type, { bubbles: true }));
}

async function fixture(path, width, height, verify) {
  const frame = document.createElement('iframe');
  frame.title = 'Test fixture';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-2000px', top: '0', width: width + 'px', height: height + 'px', border: '0' });
  try {
    const loaded = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Fixture did not load')), 8000);
      frame.addEventListener('load', () => { clearTimeout(timeout); resolve(); }, { once: true });
    });
    frame.src = sitePath(path);
    document.body.append(frame);
    await loaded;
    await verify(frame.contentDocument, frame.contentWindow);
  } finally {
    frame.remove();
  }
}

async function until(predicate) {
  for (let retry = 0; retry < 80; retry++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Expected fixture UI was unavailable');
}

async function check(name, run) {
  const entry = document.createElement('li');
  try {
    await run();
    entry.textContent = 'PASS · ' + name;
    passed++;
  } catch (error) {
    entry.textContent = 'FAIL · ' + name + ' · ' + error.message;
    failed++;
  }
  list.append(entry);
}

for (const width of [320, 390, 860]) {
  for (const height of [460, 590, 720]) {
    await check('Responsive form and reachable submit at ' + width + '×' + height, () => fixture('/', width, height, async (doc, win) => {
      await until(() => doc.querySelector('form.report'));
      const shell = doc.querySelector('.report-page');
      const card = doc.querySelector('.report-card');
      const submit = doc.querySelector('form.report button[type="submit"]');
      assert(doc.documentElement.scrollWidth <= width, 'the outer page overflows horizontally');
      assert(win.getComputedStyle(shell, '::before').content === 'none' && !doc.querySelector('.report-screen'),
        'the form still has a phone frame');
      assert(win.getComputedStyle(card).overflowY === 'visible', 'the form has its own scroll container');
      const cardWidth = card.getBoundingClientRect().width;
      assert(width < 600 ? cardWidth >= width - 48 : cardWidth <= 680,
        'the form does not fit the viewport');
      for (const id of ['category', 'location', 'description']) {
        const control = doc.getElementById(id);
        assert(control.getBoundingClientRect().height >= 44, id + ' is too small for touch');
        assert(Number.parseFloat(win.getComputedStyle(control).fontSize) >= 16, id + ' text is too small on mobile');
      }
      assert(doc.querySelector('.report-node')?.textContent.includes('CRSNA-001'), 'the default node is missing');
      assert(doc.querySelector('#location').value === 'ITB Kampus Ganesha', 'the default location is missing');
      assert(!doc.querySelector('.confirmation-note'), 'the form exposes sample or storage instructions');
      submit.focus();
      submit.scrollIntoView({ block: 'end', behavior: 'instant' });
      await until(() => {
        const button = submit.getBoundingClientRect();
        return doc.activeElement === submit && button.top >= 0 && button.bottom <= height + 1;
      });
    }));
  }
}

for (const node of [nodeSites[0], nodeSites.at(-1)]) {
  await check('Node-aware form for ' + node.id, () => fixture('/?node=' + node.id, 390, 650, async doc => {
    await until(() => doc.querySelector('.report-node'));
    assert(doc.querySelector('.report-node').textContent.includes(node.id), 'node identity is missing');
    assert(doc.querySelector('.report-node').textContent.includes(node.location), 'node location is missing');
    assert(doc.querySelector('#location').value === node.location, 'issue location is not prefilled');
    assert(doc.querySelector('#category') && doc.querySelector('input[type=file]') && doc.querySelector('textarea'),
      'original form controls are missing');
  }));
}

for (const clipboardAvailable of [true, false]) {
  const node = clipboardAvailable ? nodeSites[0] : nodeSites.at(-1);
  await check('Report confirmation with ' + (clipboardAvailable ? 'clipboard access' : 'clipboard fallback'), () =>
    fixture(clipboardAvailable ? '/' : '/?node=' + node.id, 390, 650, async (doc, win) => {
      await until(() => doc.querySelector('#category'));
      const category = doc.querySelector('#category');
      setValue(win, category, category.options[1].value, 'change');
      if (clipboardAvailable) {
        setValue(win, doc.querySelector('#location'), 'Alternate issue location');
        assert(doc.querySelector('.report-node').textContent.includes('ITB Kampus Ganesha'),
          'editing the issue location changed the node location');
      }
      setValue(win, doc.querySelector('#description'), 'Browser confirmation fixture ' + node.id);
      assert(doc.querySelector('form.report button[type=submit]').textContent === (onPages ? 'Save report' : 'Submit report'),
        'the action does not match where the report is stored');
      doc.querySelector('form.report button[type=submit]').click();
      await until(() => doc.querySelector('.reference dd'));
      assert(doc.querySelector('#report-title').textContent === (onPages ? 'Report saved' : 'Report submitted'),
        'the report confirmation misstates where the report went');
      const reference = doc.querySelector('.reference dd').textContent;
      assert(reference.length > 0, 'no reference appeared after submission');
      let copied;
      Object.defineProperty(win.navigator, 'clipboard', { value: { async writeText(value) {
        if (!clipboardAvailable) throw new win.DOMException('Clipboard unavailable');
        copied = value;
      } } });
      doc.querySelector('.copy-button').click();
      await until(() => doc.querySelector('.copy-status').textContent);
      assert((clipboardAvailable ? copied : win.getSelection().toString()) === reference,
        'the reference number was lost when copying');
      if (onPages) assert(!doc.querySelector('.report-email'), 'the browser-only form offers email follow-up');
      else {
        setValue(win, doc.querySelector('#report-email'), 'fixture@example.com');
        doc.querySelector('.email-button').click();
        await until(() => doc.querySelector('.email-status').textContent === 'Email saved.');
      }
      doc.querySelector('.confirmation .primary').click();
      await until(() => doc.querySelector('form.report'));
      assert(doc.querySelector('#location').value === node.location && !doc.querySelector('#description').value,
        'a new report did not reset the form to its original node');
    }));
}

await check('Report search respects status and All reports resets the view', () =>
  fixture('/dashboard/', 960, 700, async (doc, win) => {
    await until(() => buttonText(doc, 'Browser confirmation fixture CRSNA-001'));
    buttonText(doc, 'All reports').click();
    await until(() => buttonText(doc, 'Closed'));
    assert(buttonText(doc, 'Browser confirmation fixture CRSNA-001').closest('tr').textContent.includes('Alternate issue location'),
      'the edited issue location was not saved');
    const search = () => doc.querySelector('input[type=search]');
    buttonText(doc, 'Closed').click();
    await until(() => buttonText(doc, 'Closed').getAttribute('aria-pressed') === 'true');
    const query = 'Browser confirmation fixture CRSNA-001';
    setValue(win, search(), query);
    await until(() => search().getAttribute('value') === query);
    assert(!buttonText(doc, 'Browser confirmation fixture CRSNA-001'), 'text search bypassed the selected status');
    buttonText(doc, 'Overview').click();
    await until(() => buttonText(doc, 'All reports'));
    buttonText(doc, 'All reports').click();
    await until(() => buttonText(doc, 'Browser confirmation fixture CRSNA-001'));
    assert(buttonText(doc, 'All').getAttribute('aria-pressed') === 'true' && search().value === '',
      'the All reports shortcut kept a previous status or search');
    assert(buttonText(doc, 'Report trends'), 'Report trends disappeared');
  }));

await check('Fleet aligns with Overview and node pages list their own reports', () =>
  fixture('/dashboard/', 960, 700, async (doc, win) => {
    await until(() => doc.querySelector('.staff-heading h1')?.textContent === 'Overview');
    const overview = doc.querySelector('.staff-heading h1');
    const top = overview.getBoundingClientRect().top;
    const font = win.getComputedStyle(overview).fontSize;
    buttonText(doc, 'Fleet').click();
    await until(() => doc.querySelector('.staff-heading h1')?.textContent === 'Fleet');
    const fleet = doc.querySelector('.staff-heading h1');
    assert(Math.abs(fleet.getBoundingClientRect().top - top) <= 1 && win.getComputedStyle(fleet).fontSize === font,
      'Fleet uses a different title position or size');

    buttonText(doc, 'CRSNA-002').click();
    await until(() => doc.querySelector('.staff-empty')?.textContent === 'No reports for this node yet.');
    if (onPages) assert(doc.querySelector('.staff-node-note')?.textContent === 'Live device alerts are unavailable here.',
      'the public node page does not explain why device alerts are missing');
    buttonText(doc, 'Back to fleet').click();
    await until(() => buttonText(doc, 'CRSNA-001'));
    buttonText(doc, 'CRSNA-001').click();
    const report = 'Browser confirmation fixture CRSNA-001';
    await until(() => buttonText(doc, report));
    assert(!buttonText(doc, 'Browser confirmation fixture CRSNA-010'), 'another node’s report appeared');
    buttonText(doc, report).click();
    await until(() => doc.querySelector('.staff-description')?.textContent === report);
  }));

result.textContent = passed + ' passed · ' + failed + ' failed';
result.dataset.status = failed ? 'failed' : 'passed';
