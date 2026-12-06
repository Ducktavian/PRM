import { initCustomOption, initMultiList, personToValues, fillPersonForm, readPersonForm, CUSTOM_PRONOUNS } from './person-form.js';
import { initTagEditor } from './tag-editor.js';
import { LIST_FIELDS } from './models.js';
import { getAge, formatLocation, ADDRESS_FIELDS, locationInputName } from './helpers.js';

export function initProfileEditor({ form, container, saveButton, cancelButton, onSave, onExit }) {
    const syncCustomCategory = initCustomOption(form, 'category', 'customCategory', 'Other');
    const syncCustomPronouns = initCustomOption(form, 'pronouns', 'customPronouns', CUSTOM_PRONOUNS);
    const lists = Object.fromEntries([...form.querySelectorAll('[data-multi]')].map(list => [list.dataset.multi, initMultiList(list)]));
    const tags = Object.fromEntries([...form.querySelectorAll('[data-tag-editor]')].map(root => [root.dataset.tagEditor, initTagEditor(root)]));
    const birthday = form.elements.namedItem('birthday');
    const age = form.querySelector('[data-person-age]');
    const locationFields = form.querySelector('[data-location-fields]');
    const locationSummary = locationFields.querySelector('[data-location-summary]');
    let snapshot = null;
    let saving = false;

    const serialize = () => JSON.stringify(readPersonForm(form));
    const hasPendingTag = () => [...form.querySelectorAll('.tag-editor-input input')].some(input => input.value.trim());
    const isEditing = () => container.classList.contains('is-editing');
    const isDirty = () => isEditing() && (serialize() !== snapshot || hasPendingTag());
    const showAge = () => {
        const years = getAge(birthday.value);
        age.textContent = years === null ? 'Age is calculated from the birthday.' : `Age: ${years} years old`;
    };
    const showLocation = () => {
        const address = Object.fromEntries(ADDRESS_FIELDS.map(key => [key, form.elements.namedItem(locationInputName(key)).value.trim()]));
        locationSummary.textContent = formatLocation(address) || 'Add location';
    };

    function setEditing(editing) {
        container.classList.toggle('is-editing', editing);
        document.querySelectorAll('[data-profile-locked]').forEach(element => { element.inert = editing; });
    }
    function start(person) {
        form.reset();
        fillPersonForm(form, personToValues(person));
        lists.email.set(person.contact.emails);
        lists.phone.set(person.contact.phones);
        LIST_FIELDS.forEach(key => tags[key].set(person[key]));
        syncCustomCategory();
        syncCustomPronouns();
        showAge();
        showLocation();
        locationFields.open = false;
        snapshot = serialize();
        setEditing(true);
        form.elements.namedItem('firstName').focus();
    }
    function stop() {
        snapshot = null;
        setEditing(false);
        onExit();
    }

    birthday.addEventListener('input', showAge);
    locationFields.addEventListener('input', showLocation);
    form.addEventListener('invalid', event => {
        if (locationFields.contains(event.target)) locationFields.open = true;
    }, true);
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving || !isEditing()) return;
        Object.values(tags).forEach(editor => editor.commitPending());
        if (!form.reportValidity()) return;
        saving = true;
        saveButton.disabled = cancelButton.disabled = true;
        try {
            if (await onSave(readPersonForm(form))) stop();
        } finally {
            saving = false;
            saveButton.disabled = cancelButton.disabled = false;
        }
    });
    cancelButton.addEventListener('click', () => { if (!saving) stop(); });
    window.addEventListener('beforeunload', event => {
        if (!isDirty()) return;
        event.preventDefault();
        event.returnValue = '';
    });

    return { start, isEditing, isDirty };
}
