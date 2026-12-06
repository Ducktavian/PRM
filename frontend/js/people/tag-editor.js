export function initTagEditor(root) {
    const { tagEditor: name, label } = root.dataset;
    let tags = [];
    const hidden = Object.assign(document.createElement('input'), { type: 'hidden', name });
    const chips = Object.assign(document.createElement('div'), { className: 'tags-list' });
    chips.setAttribute('role', 'list');
    const row = Object.assign(document.createElement('div'), { className: 'form-group tag-editor-input' });
    const input = Object.assign(document.createElement('input'), { type: 'text', id: `person-${name}`, autocomplete: 'off', enterKeyHint: 'done', placeholder: `Add ${label}` });
    input.setAttribute('aria-label', `Add ${label}`);
    const add = Object.assign(document.createElement('button'), { type: 'button', className: 'btn-add-entry', textContent: '+ Add' });
    add.setAttribute('aria-label', `Add ${label}`);
    row.append(input, add);
    root.append(hidden, chips, row);

    function render() {
        hidden.value = tags.join(', ');
        chips.replaceChildren(...tags.map((tag, index) => {
            const chip = Object.assign(document.createElement('span'), { className: 'tag tag-editable', textContent: tag });
            chip.setAttribute('role', 'listitem');
            const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'tag-remove', textContent: '×' });
            remove.setAttribute('aria-label', `Remove ${tag}`);
            remove.addEventListener('click', () => {
                tags.splice(index, 1);
                render();
                changed();
                (chips.children[index] || chips.children[index - 1])?.querySelector('button').focus() ?? input.focus();
            });
            chip.append(remove);
            return chip;
        }));
    }
    function changed() { root.dispatchEvent(new Event('input', { bubbles: true })); }
    function commitPending() {
        const added = input.value.split(',').map(value => value.trim()).filter(Boolean)
            .filter(value => !tags.some(tag => tag.toLowerCase() === value.toLowerCase()));
        input.value = '';
        if (!added.length) return;
        tags.push(...added);
        render();
        changed();
    }
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); commitPending(); }
    });
    input.addEventListener('blur', commitPending);
    add.addEventListener('click', () => { commitPending(); input.focus(); });

    return {
        set(values = []) { tags = [...values]; input.value = ''; render(); },
        commitPending,
    };
}
