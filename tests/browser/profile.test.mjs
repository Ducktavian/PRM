// Run from the project root:  node --test tests/browser/profile.test.mjs
// Needs `npm ci` in backend and Chrome or Edge (or CHROME_PATH).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBrowser, startApp, launchBrowser, sleep } from './browser.mjs';

const DOCUMENT = fileURLToPath(new URL('../../frontend/js/people/person-3-mock-document.json', import.meta.url));
const ID = '6f87de45-7ef4-4e75-80b3-20c374801c01';
const skip = !findBrowser() && 'Chrome or Edge is not installed (set CHROME_PATH)';
let app, browser;

before(async () => {
    if (skip) return;
    app = await startApp();
    browser = await launchBrowser();
});
after(async () => {
    await browser?.close();
    await app?.close();
});

async function openPerson() {
    const page = await browser.newPage();
    await page.goto(`${app.url}/files.html`);
    await page.setFiles('#file-input', [DOCUMENT]);
    await sleep(600);
    await page.goto(`${app.url}/person.html?id=${ID}`);
    return page;
}
const stored = page => page.eval(id => import('/js/document-store.js').then(m => m.getDocument().people.find(p => p.id === id)), ID);
const visible = (page, selector) => page.eval(s => Boolean(document.querySelector(s)?.getClientRects().length), selector);
const setValue = (page, selector, value) => page.eval((s, v) => {
    const field = document.querySelector(s);
    field.value = v;
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}, selector, value);
const toasts = page => page.eval(() => [...document.querySelectorAll('.toast')].map(t => t.dataset.message));
async function typeInto(page, selector, text) {
    await page.click(selector);
    await page.type(text);
}
function noDialogWithin(page, ms) {
    return Promise.race([page.waitFor('Page.javascriptDialogOpening').then(() => true), sleep(ms).then(() => false)]);
}

describe('person profile inline editing', { skip }, () => {
    test('enters and leaves edit mode without touching reminders or interactions', async () => {
        const page = await openPerson();
        assert.equal(await visible(page, '[data-edit-person]'), true);
        assert.equal(await visible(page, '[data-save-profile]'), false);
        await page.click('[data-edit-person]');
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), true);
        assert.deepEqual(await Promise.all(['[data-save-profile]', '[data-cancel-edit]', '[data-edit-person]', '[data-delete-person]'].map(s => visible(page, s))), [true, true, false, false]);
        assert.equal(await page.eval(() => document.activeElement.id), 'person-first-name');
        assert.equal(await page.eval(() => document.querySelector('[data-profile-locked]').inert), true);
        assert.equal(await page.eval(() => document.getElementById('person-first-name').value), 'Alex');
        assert.deepEqual(await page.eval(() => [...document.querySelectorAll('[data-multi="email"] input')].map(i => i.value)), ['alex@example.com']);
        assert.equal(await page.eval(() => document.getElementById('person-city').value), 'Quezon City');
        assert.equal(await page.eval(() => document.querySelector('[data-person-age]').textContent), 'Age: 24 years old');
        assert.equal(await page.eval(() => document.querySelector('#profile-form [name="age"]')), null, 'age is not an input');
        await page.click('[data-cancel-edit]');
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), false);
        assert.equal(await page.eval(() => document.querySelector('[data-profile-locked]').inert), false);
        assert.equal(await page.eval(() => document.activeElement.matches('[data-edit-person]')), true);
        await page.close();
    });

    test('saves every changed field together', async () => {
        const page = await openPerson();
        await page.click('[data-edit-person]');
        await setValue(page, '#person-first-name', 'Alexander');
        await setValue(page, '#person-middle-name', 'Reyes');
        await page.click('[data-add-entry="email"]');
        await page.type('alex.work@example.com');
        await setValue(page, '#person-country', 'Philippines');
        await setValue(page, '#person-category', 'Other');
        assert.equal(await page.eval(() => document.activeElement.id), 'person-custom-category');
        await page.type('Neighbor');
        await setValue(page, '#person-birthday', '2000-01-01');
        assert.match(await page.eval(() => document.querySelector('[data-person-age]').textContent), /^Age: \d+ years old$/);
        await typeInto(page, '#person-interests', 'Chess');
        await page.press('Enter');
        await typeInto(page, '#person-interests', 'Running, Jazz');
        await page.click('[data-tag-editor="interests"] .btn-add-entry');
        await page.click('[data-tag-editor="skills"] .tag-remove');
        await typeInto(page, '#person-likes', 'Tea');
        await setValue(page, '#person-notes', 'Line one\nLine two');
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), false);
        assert.ok((await toasts(page)).includes('Person updated.'));
        const person = await stored(page);
        assert.equal(person.firstName, 'Alexander');
        assert.equal(person.middleName, 'Reyes');
        assert.deepEqual(person.contact.emails, ['alex@example.com', 'alex.work@example.com']);
        assert.equal(person.contact.location.country, 'Philippines');
        assert.equal(person.contact.location.city, 'Quezon City');
        assert.equal(person.relationship.category, 'Neighbor');
        assert.equal(person.personalInfo.birthday, '2000-01-01');
        assert.equal(person.personalInfo.gender, 'Male', 'fields without a control are kept');
        assert.deepEqual(person.interests, ['Technology', 'Photography', 'Chess', 'Running', 'Jazz']);
        assert.deepEqual(person.skills, []);
        assert.deepEqual(person.likes, ['Coffee', 'Tea'], 'text typed but not added is kept on save');
        assert.equal(person.notes, 'Line one\nLine two');
        assert.equal(person.reminders.length, 2);
        assert.equal(person.interactions.length, 1);
        assert.equal(await page.eval(() => document.querySelector('[data-person-name]').textContent), 'Alexander Reyes Santos');
        assert.equal(await page.eval(() => document.querySelector('[data-person-category] .badge').textContent), 'Neighbor');
        assert.equal(await page.eval(() => document.title), 'Alexander Reyes Santos | RELM');
        await page.close();
    });

    test('adds and removes contact rows and tags', async () => {
        const page = await openPerson();
        await page.click('[data-edit-person]');
        const phones = () => page.eval(() => [...document.querySelectorAll('[data-multi="phone"] input')].map(i => i.value));
        assert.equal(await visible(page, '[data-multi="phone"] .btn-remove-entry'), false, 'single row cannot be removed');
        await page.click('[data-add-entry="phone"]');
        await page.type('+63 911 000 0000');
        assert.deepEqual(await phones(), ['+63 900 111 2222', '+63 911 000 0000']);
        await page.click('[data-multi="phone"] .multi-input-row:first-child .btn-remove-entry');
        assert.deepEqual(await phones(), ['+63 911 000 0000']);
        assert.equal(await page.eval(() => document.querySelector('[data-multi="phone"] input').id), 'person-phone-0');
        await typeInto(page, '#person-skills', 'javascript');
        await page.press('Enter');
        assert.deepEqual(await page.eval(() => document.querySelector('[name="skills"]').value), 'JavaScript', 'duplicates are ignored');
        await page.click('[data-tag-editor="skills"] .tag-remove');
        assert.equal(await page.eval(() => document.querySelector('[name="skills"]').value), '');
        assert.equal(await page.eval(() => document.activeElement.id), 'person-skills', 'focus moves to the input');
        await page.close();
    });

    test('pronouns use a dropdown with a custom option', async () => {
        const page = await openPerson();
        await page.click('[data-edit-person]');
        assert.equal(await page.eval(() => document.getElementById('person-pronouns').tagName), 'SELECT');
        assert.equal(await page.eval(() => document.getElementById('person-pronouns').value), 'he/him');
        assert.equal(await visible(page, '#person-custom-pronouns'), false);
        await setValue(page, '#person-pronouns', 'custom');
        assert.equal(await page.eval(() => document.activeElement.id), 'person-custom-pronouns');
        await page.type('xe/xem');
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal((await stored(page)).personalInfo.pronouns, 'xe/xem');
        assert.equal(await page.eval(() => document.querySelector('[data-person-pronouns-detail]').textContent), 'xe/xem');

        await page.click('[data-edit-person]');
        assert.equal(await page.eval(() => document.getElementById('person-pronouns').value), 'custom', 'unlisted value opens as custom');
        assert.equal(await page.eval(() => document.getElementById('person-custom-pronouns').value), 'xe/xem');
        await setValue(page, '#person-pronouns', 'they/them');
        assert.equal(await visible(page, '#person-custom-pronouns'), false);
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal((await stored(page)).personalInfo.pronouns, 'they/them');

        await page.click('[data-edit-person]');
        await setValue(page, '#person-pronouns', '');
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal((await stored(page)).personalInfo.pronouns, '');
        await page.close();
    });

    test('imported pronoun values survive editing unchanged', async () => {
        const source = JSON.parse(await readFile(DOCUMENT, 'utf8'));
        const base = source.people[0];
        const values = ['he/him', 'He/Him', 'xe/xem', 'any pronouns', ''];
        source.people = values.map((pronouns, i) => ({ ...structuredClone(base), id: `p${i}`, reminders: [], interactions: [], personalInfo: { ...base.personalInfo, pronouns } }));
        const folder = await mkdtemp(join(tmpdir(), 'relm-pronouns-'));
        const file = join(folder, 'pronouns.json');
        await writeFile(file, JSON.stringify(source));
        const page = await browser.newPage();
        await page.goto(`${app.url}/files.html`);
        await page.setFiles('#file-input', [file]);
        await sleep(600);
        for (const [i, pronouns] of values.entries()) {
            await page.goto(`${app.url}/person.html?id=p${i}`);
            await page.click('[data-edit-person]');
            const listed = ['', 'she/her', 'he/him', 'they/them', 'she/they', 'he/they'].includes(pronouns);
            assert.equal(await page.eval(() => document.getElementById('person-pronouns').value), listed ? pronouns : 'custom', `select for "${pronouns}"`);
            assert.equal(await visible(page, '#person-custom-pronouns'), !listed);
            if (!listed) assert.equal(await page.eval(() => document.getElementById('person-custom-pronouns').value), pronouns);
            await page.click('[data-save-profile]');
            await sleep(250);
            const saved = await page.eval(id => import('/js/document-store.js').then(m => m.getDocument().people.find(p => p.id === id).personalInfo.pronouns), `p${i}`);
            assert.equal(saved, pronouns, `"${pronouns}" is kept`);
        }
        await page.close();
        await rm(folder, { recursive: true, force: true });
    });

    test('profile header is compact in edit mode and restored in view mode', async () => {
        const page = await openPerson();
        const summary = ['[data-person-pronouns]', '[data-person-category]', '[data-person-role-company]'];
        const header = () => page.eval(() => {
            const box = document.querySelector('.person-profile-header').getBoundingClientRect();
            const avatar = document.querySelector('[data-person-avatar]').getBoundingClientRect();
            return { height: box.height, offset: Math.abs((avatar.top + avatar.height / 2) - (box.top + box.height / 2)) };
        });
        const viewHeight = (await header()).height;
        await page.click('[data-edit-person]');
        assert.deepEqual(await Promise.all(summary.map(s => visible(page, s))), [false, false, false], 'summary hidden');
        assert.equal(await page.eval(() => document.querySelector('[data-person-name]').textContent), 'Alex Santos', 'heading kept for screen readers');
        const edit = await header();
        assert.ok(edit.height < viewHeight, `header shrinks (${edit.height} < ${viewHeight})`);
        assert.ok(edit.offset <= 2, `avatar centred (off by ${edit.offset}px)`);
        await page.click('[data-cancel-edit]');
        assert.deepEqual(await Promise.all(summary.map(s => visible(page, s))), [true, true, true], 'summary restored');
        assert.equal((await header()).height, viewHeight);
        await page.close();
    });

    test('cancel restores the original profile', async () => {
        const page = await openPerson();
        const before = await stored(page);
        await page.click('[data-edit-person]');
        await setValue(page, '#person-first-name', 'Changed');
        await page.click('[data-tag-editor="interests"] .tag-remove');
        await page.click('[data-add-entry="email"]');
        await page.type('extra@example.com');
        await page.click('[data-cancel-edit]');
        assert.deepEqual(await stored(page), before);
        assert.equal(await page.eval(() => document.querySelector('[data-person-name]').textContent), 'Alex Santos');
        await page.click('[data-edit-person]');
        assert.equal(await page.eval(() => document.getElementById('person-first-name').value), 'Alex');
        assert.equal(await page.eval(() => document.querySelector('[name="interests"]').value), 'Technology, Photography');
        assert.equal(await page.eval(() => document.querySelectorAll('[data-multi="email"] input').length), 1);
        await page.close();
    });

    test('required fields and failed saves keep the user in edit mode with their input', async () => {
        const page = await openPerson();
        const before = await stored(page);
        await page.click('[data-edit-person]');
        await setValue(page, '#person-first-name', '   ');
        await setValue(page, '#person-last-name', 'Edited');
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), true);
        assert.ok((await toasts(page)).includes('Enter a first name.'), 'model validation message is shown');
        assert.deepEqual(await stored(page), before, 'nothing is saved');
        assert.equal(await page.eval(() => document.getElementById('person-last-name').value), 'Edited');

        await setValue(page, '#person-first-name', '');
        await page.click('[data-save-profile]');
        assert.equal(await page.eval(() => document.getElementById('person-first-name').matches(':invalid')), true);
        assert.deepEqual(await stored(page), before);

        await setValue(page, '#person-first-name', 'Alex');
        await page.eval(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); }; });
        await page.click('[data-save-profile]');
        await sleep(300);
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), true);
        assert.ok((await toasts(page)).includes('Unable to save the working draft in this browser tab.'));
        assert.deepEqual(await stored(page), before, 'no partial update');
        assert.equal(await page.eval(() => document.getElementById('person-last-name').value), 'Edited');
        await page.close();
    });

    test('warns before leaving with unsaved edits only', async () => {
        const page = await openPerson();
        await page.click('[data-edit-person]');
        let dialog = noDialogWithin(page, 1500);
        await page.click('.back-link');
        assert.equal(await dialog, false, 'no warning without changes');
        await sleep(500);

        await page.goto(`${app.url}/person.html?id=${ID}`);
        await page.click('[data-edit-person]');
        await typeInto(page, '#person-skills', 'Pending tag');
        dialog = page.waitFor('Page.javascriptDialogOpening');
        const click = page.click('.back-link');
        assert.equal((await dialog).type, 'beforeunload', 'typed tag counts as a change');
        await page.handleDialog(false);
        await click;
        await sleep(300);
        assert.match(await page.eval(() => location.pathname), /person\.html$/);
        assert.equal(await page.eval(() => document.querySelector('main').classList.contains('is-editing')), true);
        await page.close();
    });

    test('Add Person modal still adds people', async () => {
        const page = await openPerson();
        await page.goto(`${app.url}/people.html`);
        const count = () => page.eval(() => import('/js/document-store.js').then(m => m.getDocument().people.length));
        const start = await count();
        await page.click('#open-add-person-btn');
        await sleep(100);
        assert.equal(await page.eval(() => location.hash), '#person-modal');
        await typeInto(page, '#person-first-name', 'Morgan');
        await setValue(page, '#person-category', 'Mentor');
        await typeInto(page, '#person-email-0', 'morgan@example.com');
        await page.click('[data-add-entry="email"]');
        await page.type('m2@example.com');
        await typeInto(page, '#person-interests', 'Climbing, Tea');
        await page.click('#person-modal [type="submit"]');
        await sleep(300);
        assert.equal(await count(), start + 1);
        const added = await page.eval(() => import('/js/document-store.js').then(m => m.getDocument().people.at(-1)));
        assert.equal(added.firstName, 'Morgan');
        assert.equal(added.relationship.category, 'Mentor');
        assert.deepEqual(added.contact.emails, ['morgan@example.com', 'm2@example.com']);
        assert.deepEqual(added.interests, ['Climbing', 'Tea']);
        assert.ok((await toasts(page)).includes('Person added to your network.'));
        await page.close();
    });

    test('saved changes appear on People, Interactions and Dashboard', async () => {
        const page = await openPerson();
        await page.click('[data-edit-person]');
        await setValue(page, '#person-first-name', 'Alexis');
        await page.click('[data-save-profile]');
        await sleep(300);
        for (const path of ['/people.html', '/interactions.html', '/']) {
            await page.goto(app.url + path);
            await sleep(300);
            const text = await page.eval(() => document.querySelector('main').innerText);
            assert.ok(text.includes('Alexis Santos'), `${path} shows the new name`);
            assert.ok(!/\bAlex Santos\b/.test(text), `${path} has no stale name`);
        }
        await page.close();
    });

    test('mobile: no horizontal overflow and actions stay reachable', async () => {
        const page = await openPerson();
        await page.viewport(390, 844, true);
        await page.goto(`${app.url}/person.html?id=${ID}`);
        await page.click('[data-edit-person]');
        assert.equal(await page.eval(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.eval(() => window.scrollTo(0, document.body.scrollHeight / 2));
        await sleep(100);
        const bar = await page.eval(() => document.querySelector('[data-save-profile]').getBoundingClientRect().toJSON());
        assert.ok(bar.top >= 0 && bar.bottom <= 120, `save button in view (top ${bar.top})`);
        await page.close();
    });
});
