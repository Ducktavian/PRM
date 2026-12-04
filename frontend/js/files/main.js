import { showToast, showErrorToast, notifyStoreError } from '../toast.js';
import {
    createDocument,
    openDocument,
    downloadDocument
} from "../api.js";

import {
    getDocument,
    setDocument,
    getFilename,
    getStoreError,
    isDirty,
    markDownloaded,
    closeDocument
} from "../document-store.js";

const fileInput = document.getElementById("file-input");
const chooseFileButton = document.getElementById("choose-file-button");
const downloadBackupButton = document.getElementById("download-backup-button");
const createNewFileButton = document.getElementById("create-new-file-button");
const closeFileButton = document.getElementById("close-file-button");

const currentFileNameElement = document.getElementById("current-file-name");
const peopleCountElement = document.getElementById("people-count");
const interactionCountElement = document.getElementById("interaction-count");
const reminderCountElement = document.getElementById("reminder-count");
const fileUpdatedElement = document.getElementById("file-updated");

const replaceFileModal = document.getElementById("replace-file-modal");
const replaceFileMessage = document.getElementById("replace-file-message");
const replaceModalCancelButton = document.getElementById("replace-modal-cancel-button");
const replaceModalConfirmButton = document.getElementById("replace-modal-confirm-button");

const closeFileModal = document.getElementById("close-file-modal");
const closeModalCancelButton = document.getElementById("close-modal-cancel-button");
const closeModalConfirmButton = document.getElementById("close-modal-confirm-button");

const createNewFileModal = document.getElementById("create-new-file-modal");
const createModalCancelButton = document.getElementById("create-modal-cancel-button");
const createModalConfirmButton = document.getElementById("create-modal-confirm-button");
const actionControls = [fileInput, chooseFileButton, downloadBackupButton, createNewFileButton,
    closeFileButton, closeModalCancelButton, closeModalConfirmButton,
    createModalCancelButton, createModalConfirmButton,
    replaceModalCancelButton, replaceModalConfirmButton];
let busy = false;
let operationVersion = 0;
let pendingFile = null;

function setBusy(value) {
    busy = value;
    actionControls.forEach(control => { control.disabled = value; });
    downloadBackupButton.disabled = closeFileButton.disabled = value || !getDocument();
    document.querySelector('main').setAttribute('aria-busy', String(value));
}

async function runOperation(actionId, action) {
    if (busy) return;
    const version = ++operationVersion;
    const isCurrent = () => version === operationVersion;
    setBusy(true);
    try { await action(isCurrent); }
    catch (error) {
        if (isCurrent()) {
            showErrorToast(error, { title: 'File action failed', action: actionId });
        }
    } finally { if (isCurrent()) setBusy(false); }
}

function countNestedRecords(people, key) {
    return people.reduce(function (total, person) {
        return total + (
            Array.isArray(person[key]) ? person[key].length : 0
        );
    }, 0);
}

function updateFileInformation(message = "", action = "") {
    const currentDocument = getDocument();
    downloadBackupButton.disabled = closeFileButton.disabled = busy || !currentDocument;
    notifyStoreError(getStoreError());
    if (message) showToast(message, { duration: 5000, action });

    if (!currentDocument) {
        currentFileNameElement.textContent = "No file open";
        currentFileNameElement.classList.remove("is-open");

        peopleCountElement.textContent = "0 people";
        interactionCountElement.textContent = "0 interactions";
        reminderCountElement.textContent = "0 reminders";
        fileUpdatedElement.textContent = "No file loaded";

        return;
    }

    const people = Array.isArray(currentDocument.people)
        ? currentDocument.people
        : [];

    currentFileNameElement.textContent =
        getFilename() || "relm-personal-network.json";
    currentFileNameElement.classList.add("is-open");

    peopleCountElement.textContent = `${people.length} people`;

    interactionCountElement.textContent =
        `${countNestedRecords(people, "interactions")} interactions`;

    reminderCountElement.textContent =
        `${countNestedRecords(people, "reminders")} reminders`;

    fileUpdatedElement.textContent = isDirty()
        ? "Unsaved changes"
        : "No unsaved changes";
}

chooseFileButton.addEventListener("click", function () {
    fileInput.click();
});

async function openChosenFile(file) {
    await runOperation("load-document", async isCurrent => {
        const document = await openDocument(file);
        if (!isCurrent()) return;
        setDocument(document, file.name);
        updateFileInformation("File opened", "load-document");
        replaceFileModal.style.display = "none";
        pendingFile = null;
    });
}

fileInput.addEventListener("change", async function () {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file || busy) return;

    if (getDocument()) {
        pendingFile = file;
        replaceFileMessage.textContent = isDirty()
            ? "Opening another file will replace the current file and discard unsaved changes. Download a backup first if you want to keep them."
            : "Opening another file will replace the current file in this session. Download a backup first if you want to keep a copy.";
        replaceFileModal.style.display = "flex";
        replaceModalCancelButton.focus();
        return;
    }
    await openChosenFile(file);
});

replaceModalCancelButton.addEventListener("click", function () {
    pendingFile = null;
    replaceFileModal.style.display = "none";
    chooseFileButton.focus();
});

replaceModalConfirmButton.addEventListener("click", async function () {
    if (!pendingFile || busy) return;
    const file = pendingFile;
    pendingFile = null;
    replaceFileModal.style.display = "none";
    await openChosenFile(file);
    if (!busy) chooseFileButton.focus();
});

createNewFileButton.addEventListener("click", function () {
    createNewFileModal.style.display = "flex";
});

createModalCancelButton.addEventListener("click", function () {
    createNewFileModal.style.display = "none";
});

createModalConfirmButton.addEventListener("click", async function () {
    await runOperation("load-document", async isCurrent => {
        const document = await createDocument();
        if (!isCurrent()) return;
        setDocument(document, "relm-personal-network.json");
        updateFileInformation("New file created", "load-document");

        createNewFileModal.style.display = "none";
    });
});

downloadBackupButton.addEventListener("click", async function () {
    if (busy) return;
    const document = getDocument();

    if (!document) {
        if (getStoreError()) notifyStoreError(getStoreError(), { repeat: true });
        else showToast('Open a file before downloading a copy.', { type: 'info' });
        return;
    }

    const filename = getFilename();
    await runOperation("download-backup", async isCurrent => {
        await downloadDocument(document, filename, isCurrent);
        if (!isCurrent()) return;
        markDownloaded(document, filename);
        updateFileInformation("Backup downloaded", "download-backup");
    });
});

closeFileButton.addEventListener("click", function () {
    closeFileModal.style.display = "flex";
});

closeModalCancelButton.addEventListener("click", function () {
    closeFileModal.style.display = "none";
});

closeModalConfirmButton.addEventListener("click", async function () {
    await runOperation("close-file", async () => {
        closeDocument();
        updateFileInformation('File closed', "close-file");
        closeFileModal.style.display = "none";
    });
});

updateFileInformation();
window.addEventListener('pagehide', () => { operationVersion++; pendingFile = null; });
window.addEventListener('pageshow', () => {
    operationVersion++;
    setBusy(false);
    createNewFileModal.style.display = 'none';
    closeFileModal.style.display = 'none';
    replaceFileModal.style.display = 'none';
    pendingFile = null;
    updateFileInformation();
});
