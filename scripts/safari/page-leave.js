// Checks in a real browser that the Anulytics page leave event arrives when the tab is closed (ANU-10),
// and that the back button returns to the earlier scroll position (ANU-17).
// Usage: npm run build, then BROWSER=safari node page-leave.js
const http = require('http');
const path = require('path');
const { buildSync } = require('esbuild');
const { Builder } = require('selenium-webdriver');

const RUNS = 20;
const PORT = 8098;
const URL = `http://127.0.0.1:${PORT}`;
const dist = process.env.ANU_DIST || path.resolve(__dirname, '../../dist/index.js');

const app = `
const Anu = require(${JSON.stringify(dist)}).default;
const h = Anu.createElement;
const { Route, configure, goTo } = Anu.History;
configure({ scroll: true });
window.goTo = goTo;
const page = (text, height) => () => h('div', { style: { height } }, text);
Anu.render(
    h(Anu.Anulytics.Provider, { analyticsUrl: '/analytics', enabled: true, trackBots: true, onSuccess() {}, onFail() {} },
        h('div', {},
            h(Route, { path: '/', exact: true, component: page('Home', '5000px') }),
            h(Route, { path: '/next', component: page('Next', '6000px') }))),
    document.getElementById('root'));
`;
const bundle = buildSync({
    stdin: { contents: app, resolveDir: __dirname },
    bundle: true,
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' }
}).outputFiles[0].text;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let events = [];

const server = http.createServer((request, response) => {
    if (request.method === 'POST') {
        let body = '';
        request.on('data', chunk => (body += chunk));
        request.on('end', () => {
            events.push(...JSON.parse(body));
            response.setHeader('Content-Type', 'application/json');
            response.end('{}');
        });
    } else if (request.url === '/bundle.js') {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(bundle);
    } else {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(request.url === '/other'
            ? 'other'
            : '<!doctype html><title>t</title><div id="root"></div><script src="/bundle.js"></script>');
    }
});

const hasLeft = () => events.some(event => event.pageLeave && event.pageLeave.eventType === '/next');

const waitForLeave = async () => {
    for (let i = 0; i < 50 && !hasLeft(); i++) {
        await sleep(100);
    }

    return hasLeft();
};

const main = async () => {
    await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));
    const driver = await new Builder().forBrowser(process.env.BROWSER || 'safari').build();
    let failures = 0;

    try {
        const capabilities = await driver.getCapabilities();
        console.log(capabilities.getBrowserName(), capabilities.getBrowserVersion());
        const first = await driver.getWindowHandle();

        for (const how of ['close the tab', 'open another page']) {
            let arrived = 0;

            for (let i = 0; i < RUNS; i++) {
                await driver.switchTo().newWindow('tab');
                await driver.get(`${URL}/`);
                await sleep(300);
                events = [];
                await driver.executeScript("goTo('/next')");

                if (how === 'open another page') {
                    await driver.get(`${URL}/other`);
                } else {
                    await driver.close();
                }

                arrived += (await waitForLeave()) ? 1 : 0;

                if (how === 'open another page') {
                    await driver.close();
                }

                await driver.switchTo().window(first);
            }

            console.log(`page leave event, ${how}: ${arrived}/${RUNS}`);
            failures += RUNS - arrived;
        }

        await driver.get(`${URL}/`);
        await sleep(300);
        await driver.executeScript('scrollTo(0, 2000)');
        await sleep(300);
        await driver.executeScript("goTo('/next')");
        await sleep(500);
        await driver.executeScript('history.back()');
        await sleep(1000);
        const top = Math.round(await driver.executeScript('return scrollY'));
        console.log(`scroll position after back: ${top} (expected 2000)`);
        failures += top === 2000 ? 0 : 1;
    } finally {
        await driver.quit();
        server.close();
    }

    process.exit(failures ? 1 : 0);
};

main().catch(error => {
    console.error(error);
    process.exit(1);
});
