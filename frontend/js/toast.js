/*
 * Durations: success 3s, info/warning 5s, error 8s, critical error until dismissed.
 * Critical = the working draft is at risk and retrying won't help.
 * When full, the lowest-priority toast is evicted first; critical errors never are.
 * A repeated message refreshes its toast. A non-error toast with an `action`
 * closes that action's error toasts.
 */
const icons = { success: 'check-circle-fill', info: 'info-circle-fill', warning: 'exclamation-triangle-fill', error: 'exclamation-circle-fill' };
const titles = { success: 'Success', info: 'Information', warning: 'Please check', error: 'Something went wrong' };
const durations = { success: 3000, info: 5000, warning: 5000, error: 8000 };
const LONG_MESSAGE_DURATION = 8000;
const MAX_VISIBLE = 3;
const EVICTION_ORDER = ['success', 'info', 'warning', 'error'];
const STORE_ACTION = 'restore-draft';
const pendingKey = 'prm-next-page-toast';
const controllers = new WeakMap();
let region;
let lastStoreError = '';

function getRegion() {
    if (!region) {
        region = document.createElement('div');
        region.className = 'toast-region';
        region.setAttribute('aria-label', 'Notifications');
        region.setAttribute('role', 'region');
        region.setAttribute('popover', 'manual');
    }
    // Native modal dialogs make sibling content inert. Keep their notifications
    // inside the active dialog so they stay visible, announced, and dismissible.
    const host = document.querySelector('dialog[open]') || document.body;
    if (region.parentElement !== host) host.append(region);
    if (region.showPopover && !region.matches(':popover-open')) region.showPopover();
    return region;
}

function visibleToasts() {
    return region ? [...region.children].filter(toast => controllers.has(toast)) : [];
}

function defaultDuration(message, type, critical) {
    if (critical) return 0;
    const text = message.trim();
    const long = text.length > 100 || text.split(/\s+/).length > 20;
    return long ? Math.max(durations[type], LONG_MESSAGE_DURATION) : durations[type];
}

function makeRoom() {
    let toasts = visibleToasts();
    while (toasts.length >= MAX_VISIBLE) {
        const victim = EVICTION_ORDER
            .flatMap(type => toasts.filter(toast => toast.dataset.type === type && !toast.dataset.critical))[0];
        if (!victim) return;
        controllers.get(victim).dismiss();
        toasts = visibleToasts();
    }
}

export function showToast(message, { type = 'success', title, duration, critical = false, action = '' } = {}) {
    if (!icons[type]) type = 'info';
    message = String(message);
    critical = type === 'error' && Boolean(critical);
    title ??= titles[type];
    duration ??= defaultDuration(message, type, critical);
    const options = { title, duration, critical, action };
    const container = getRegion();
    if (action && type !== 'error') dismissToasts(action);
    const existing = visibleToasts().find(toast => toast.dataset.message === message && toast.dataset.type === type);
    if (existing) {
        if (existing.dataset.critical) Object.assign(options, { critical: true, duration: 0 });
        return controllers.get(existing).refresh(options);
    }
    makeRoom();

    const returnFocus = document.activeElement;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.dataset.message = message;
    toast.dataset.type = type;
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.style.setProperty('--toast-icon', `url("${new URL(`../assets/status/${icons[type]}.svg`, import.meta.url).href}")`);
    icon.setAttribute('aria-hidden', 'true');
    const content = document.createElement('div');
    content.className = 'toast-content';
    content.setAttribute('role', type === 'error' ? 'alert' : 'status');
    content.setAttribute('aria-atomic', 'true');
    const heading = document.createElement('strong');
    const text = document.createElement('p');
    text.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    toast.append(icon, content, close);

    let timer = 0;
    let resumeTask = 0;
    let announceTask = 0;
    let remaining = 0;
    let started = 0;
    let removed = false;

    function apply(next) {
        heading.textContent = next.title;
        duration = next.duration;
        remaining = duration;
        started = 0;
        if (next.critical) toast.dataset.critical = 'true'; else delete toast.dataset.critical;
        if (next.action) toast.dataset.action = next.action; else delete toast.dataset.action;
    }
    function resume() {
        clearTimeout(timer);
        if (removed || !duration || toast.matches(':hover') || toast.contains(document.activeElement)) return;
        started = Date.now();
        timer = setTimeout(dismiss, remaining);
    }
    function pause() {
        clearTimeout(timer);
        if (started) remaining = Math.max(0, remaining - (Date.now() - started));
        started = 0;
    }
    function dismiss() {
        if (removed) return;
        removed = true;
        clearTimeout(timer);
        clearTimeout(resumeTask);
        clearTimeout(announceTask);
        controllers.delete(toast);
        const restoreFocus = toast.contains(document.activeElement);
        toast.remove();
        if (restoreFocus && returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
    }
    function refresh(next) {
        pause();
        apply(next);
        if (!toast.contains(document.activeElement)) container.append(toast);
        toast.style.animation = 'none';
        void toast.offsetWidth;
        toast.style.animation = '';
        content.replaceChildren();
        clearTimeout(announceTask);
        announceTask = setTimeout(() => { if (!removed) content.append(heading, text); }, 50);
        resume();
    }

    apply(options);
    controllers.set(toast, { dismiss, refresh });
    container.append(toast);
    // Populate the already attached live region, without moving keyboard focus.
    content.append(heading, text);
    close.addEventListener('click', dismiss);
    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', resume);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', () => {
        clearTimeout(resumeTask);
        resumeTask = setTimeout(resume, 0);
    });
    resume();
}

export function showErrorToast(error, { fallback = 'Please try again.', ...options } = {}) {
    showToast(error?.message || fallback, { ...options, type: 'error', critical: options.critical ?? Boolean(error?.critical) });
}

export function dismissToasts(action) {
    visibleToasts()
        .filter(toast => toast.dataset.type === 'error' && toast.dataset.action === action)
        .forEach(toast => controllers.get(toast).dismiss());
}

export function notifyStoreError(message, { repeat = false } = {}) {
    if (message && (repeat || message !== lastStoreError)) {
        showToast(message, { type: 'error', critical: true, action: STORE_ACTION, title: 'Could not restore your file' });
    } else if (!message && lastStoreError) {
        dismissToasts(STORE_ACTION);
    }
    lastStoreError = message || '';
}

export function toastAfterNavigation(message) {
    try { sessionStorage.setItem(pendingKey, JSON.stringify({ message, time: Date.now() })); }
    catch { showToast(message); }
}

new MutationObserver(records => {
    if (region?.children.length && records.some(record => record.target.tagName === 'DIALOG')) getRegion();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['open'], subtree: true });
try {
    const saved = sessionStorage.getItem(pendingKey);
    if (saved) {
        sessionStorage.removeItem(pendingKey);
        const pending = JSON.parse(saved);
        if (Date.now() - pending.time < 15000) showToast(pending.message);
    }
} catch { /* Storage errors are reported by the document-store consumer. */ }
