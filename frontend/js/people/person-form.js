import { LOCATION_FIELDS, locationInputName } from './helpers.js';
import { STANDARD_CATEGORIES, LIST_FIELDS } from './models.js';

export const PRONOUN_OPTIONS = ['she/her', 'he/him', 'they/them', 'she/they', 'he/they'];
export const CUSTOM_PRONOUNS = 'custom';

export function initCustomOption(form, selectName, inputName, trigger) {
    const select = form.elements.namedItem(selectName);
    const input = form.elements.namedItem(inputName);
    const group = input.closest('.form-group');
    const sync = (focus = false) => {
        const custom = select.value === trigger;
        group.hidden = !custom;
        input.disabled = !custom;
        if (custom && focus) input.focus();
    };
    select.addEventListener('change', () => sync(true));
    return sync;
}

export function initMultiList(list) {
    const { multi: name, type, label, placeholder } = list.dataset;
    const changed = () => list.dispatchEvent(new Event('input', { bubbles: true }));
    function sync() {
        const rows = [...list.children];
        rows.forEach((row, i) => {
            row.querySelector('input').id = `person-${name}-${i}`;
            row.querySelector('.btn-remove-entry').hidden = rows.length === 1;
        });
    }
    function add(value = '') {
        const index = list.children.length;
        const row = document.createElement('div');
        row.className = 'multi-input-row';
        const input = Object.assign(document.createElement('input'), { type, name, value, placeholder });
        if (index > 0) input.setAttribute('aria-label', `${label} ${index + 1}`);
        const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn-remove-entry', textContent: '×' });
        remove.setAttribute('aria-label', `Remove ${label}`);
        remove.addEventListener('click', () => {
            const next = row.nextElementSibling || row.previousElementSibling;
            row.remove();
            sync();
            next?.querySelector('input').focus();
            changed();
        });
        row.append(input, remove);
        list.append(row);
        sync();
        return input;
    }
    function set(values = []) {
        list.replaceChildren();
        (values.length ? values : ['']).forEach(value => add(value));
    }
    set();
    list.parentElement.querySelector(`[data-add-entry="${name}"]`)?.addEventListener('click', () => { add().focus(); changed(); });
    return { add, set };
}

export function personToValues(person) {
    const { contact, personalInfo, relationship } = person;
    const standard = STANDARD_CATEGORIES.includes(relationship.category);
    const location = contact.location && typeof contact.location === 'object' ? contact.location : {};
    const pronouns = personalInfo.pronouns ?? '';
    const listed = !pronouns || PRONOUN_OPTIONS.includes(pronouns);
    return {
        firstName: person.firstName, middleName: person.middleName, lastName: person.lastName,
        category: standard ? relationship.category : 'Other', customCategory: standard ? '' : relationship.category,
        ...personalInfo,
        pronouns: listed ? pronouns : CUSTOM_PRONOUNS, customPronouns: listed ? '' : pronouns,
        ...Object.fromEntries(LOCATION_FIELDS.map(key => [locationInputName(key), location[key]])),
        preferredContact: contact.preferredContact,
        workplace: relationship.workplaceOrSchool, dateMet: relationship.dateYouMet, howMet: relationship.howYouMet, notes: person.notes,
        ...Object.fromEntries(LIST_FIELDS.map(key => [key, person[key].join(', ')])),
    };
}

export function fillPersonForm(form, values) {
    for (const [key, value] of Object.entries(values)) {
        const field = form.elements.namedItem(key);
        if (!field || field instanceof RadioNodeList) continue;
        if (field.tagName === 'SELECT' && ![...field.options].some(o => o.value === (value ?? ''))) field.add(new Option(value ?? '', value ?? ''));
        field.value = value ?? '';
    }
}

export function readPersonForm(form) {
    const data = new FormData(form);
    const values = { ...Object.fromEntries(data), emails: data.getAll('email'), phones: data.getAll('phone') };
    if (data.has('customPronouns')) values.pronouns = values.customPronouns;
    delete values.customPronouns;
    return values;
}
