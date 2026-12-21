import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const CANDIDATES = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
];

export function findBrowser() {
    return CANDIDATES.find(path => path && existsSync(path)) || null;
}

export async function startApp() {
    const require = createRequire(import.meta.url);
    const app = require('../../backend/server.js');
    const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)); });
    return { url: `http://localhost:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

export async function launchBrowser() {
    const executable = findBrowser();
    if (!executable) throw new Error('Chrome or Edge not found; set CHROME_PATH.');
    const profile = await mkdtemp(join(tmpdir(), 'relm-browser-'));
    const child = spawn(executable, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check', '--window-size=1280,900',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    const endpoint = await new Promise((resolve, reject) => {
        let output = '';
        child.stderr.on('data', chunk => {
            output += chunk;
            const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
            if (match) resolve(match[1]);
        });
        child.once('exit', code => reject(new Error(`Browser exited (${code}): ${output}`)));
    });
    const socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

    let nextId = 0;
    const calls = new Map();
    const listeners = new Set();
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== undefined) {
            const call = calls.get(message.id);
            calls.delete(message.id);
            if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
            else call.resolve(message.result);
        } else listeners.forEach(listener => listener(message));
    };
    function send(method, params = {}, sessionId) {
        const id = ++nextId;
        socket.send(JSON.stringify({ id, method, params, sessionId }));
        return new Promise((resolve, reject) => calls.set(id, { resolve, reject, method }));
    }
    function waitForEvent(sessionId, method) {
        return new Promise(resolve => {
            const listener = message => {
                if (message.sessionId === sessionId && message.method === method) { listeners.delete(listener); resolve(message.params); }
            };
            listeners.add(listener);
        });
    }

    async function newPage({ initScript } = {}) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const call = (method, params) => send(method, params, sessionId);
        await call('Page.enable');
        await call('Runtime.enable');
        if (initScript) await call('Page.addScriptToEvaluateOnNewDocument', { source: initScript });

        const page = {
            async goto(url) {
                const loaded = waitForEvent(sessionId, 'Page.loadEventFired');
                const leave = message => {
                    if (message.sessionId === sessionId && message.method === 'Page.javascriptDialogOpening' && message.params.type === 'beforeunload') {
                        call('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
                    }
                };
                listeners.add(leave);
                try {
                    await call('Page.navigate', { url });
                    await loaded;
                } finally {
                    listeners.delete(leave);
                }
            },
            async eval(fn, ...args) {
                const { result, exceptionDetails } = await call('Runtime.evaluate', {
                    expression: `(${fn})(...${JSON.stringify(args)})`,
                    awaitPromise: true, returnByValue: true, userGesture: true,
                });
                if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
                return result.value;
            },
            async center(selector) {
                const point = await page.eval(s => {
                    const element = document.querySelector(s);
                    element?.scrollIntoView({ block: 'center', inline: 'center' });
                    const r = element?.getBoundingClientRect();
                    return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
                }, selector);
                if (!point) throw new Error(`No element for ${selector}`);
                return point;
            },
            // Hover only registers in the front tab.
            async mouseMove(x, y) {
                await call('Page.bringToFront');
                await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
            },
            async hover(selector) { const { x, y } = await page.center(selector); await page.mouseMove(x, y); },
            async click(selector) {
                const { x, y } = await page.center(selector);
                await page.mouseMove(x, y);
                await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
                await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
            },
            async setFiles(selector, files) {
                const { root } = await call('DOM.getDocument');
                const { nodeId } = await call('DOM.querySelector', { nodeId: root.nodeId, selector });
                await call('DOM.setFileInputFiles', { nodeId, files });
            },
            async type(text) { await call('Input.insertText', { text }); },
            async press(key) {
                const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8 };
                const params = { key, code: key, windowsVirtualKeyCode: codes[key] ?? 0 };
                await call('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: key === 'Enter' ? '\r' : undefined });
                await call('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
            },
            waitFor: method => waitForEvent(sessionId, method),
            handleDialog: accept => call('Page.handleJavaScriptDialog', { accept }),
            async viewport(width, height, mobile = false) {
                await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
            },
            async screenshot(path, fullPage = false) {
                const { data } = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
                await writeFile(path, Buffer.from(data, 'base64'));
            },
            close: () => send('Target.closeTarget', { targetId }),
        };
        return page;
    }

    async function close() {
        socket.close();
        child.kill();
        await new Promise(resolve => (child.exitCode !== null ? resolve() : child.once('exit', resolve)));
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
    return { newPage, close };
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
