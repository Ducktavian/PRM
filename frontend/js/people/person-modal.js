import { updateDocument, getDocument } from './document-access.js';
import { savePerson } from './models.js';
import { initDialogs } from './dialogs.js';
import { initCustomOption, initMultiList, readPersonForm } from './person-form.js';
import { showToast, showErrorToast } from '../toast.js';
export function initPersonModal(onSaved = () => {}) {
    initDialogs();
    const modal = document.getElementById('person-modal');
    const form = modal.querySelector('form');
    const button = form.querySelector('[type="submit"]');
    const error = modal.querySelector('[role="alert"]');
    const syncCustomCategory = initCustomOption(form, 'category', 'customCategory', 'Other');
    const lists = [...form.querySelectorAll('[data-multi]')].map(initMultiList);

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (button.disabled || !form.reportValidity()) return;
        error.textContent = '';
        button.disabled = true;
        const action = 'save-person:new';
        try {
            const values = readPersonForm(form);
            await updateDocument(document => { savePerson(document, values); });
            location.hash = '';
            onSaved();
            showToast('Person added to your network.', { action });
        } catch (failure) { showErrorToast(failure, { title: 'Could not save person', action }); }
        finally { button.disabled = false; }
    });
    function openAdd() {
        if (!getDocument()) return;
        form.reset(); error.textContent = '';
        lists.forEach(list => list.set());
        syncCustomCategory();
        location.hash = 'person-modal';
    }
    return { openAdd };
}
