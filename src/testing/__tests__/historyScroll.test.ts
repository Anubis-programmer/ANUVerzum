import Anu from '../../index';
import { act, waitFor } from '../index';

const { History } = Anu;

describe('History.configure({ scroll: true })', () => {
    let now = 0;
    let frames: Map<number, () => void>;
    let pageHeight = 0;
    let scrollTo: jest.SpyInstance;
    const spies: jest.SpyInstance[] = [];

    const place = (top: number) => {
        Object.defineProperty(window, 'scrollY', { value: top, configurable: true });
        window.dispatchEvent(new Event('scroll'));
    };

    const setPageHeight = (height: number) => {
        pageHeight = height;

        if (window.scrollY > height - 600) {
            place(Math.max(0, height - 600));
        }
    };

    const runFrames = (count = 10) => {
        for (let i = 0; i < count; i++) {
            const waiting = [...frames.values()];
            frames.clear();
            now += 16;
            waiting.forEach(callback => callback());
        }
    };

    beforeEach(() => {
        now = 1000;
        frames = new Map();
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/start');
        let id = 0;
        spies.push(
            jest.spyOn(Date, 'now').mockImplementation(() => now),
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
                frames.set(++id, callback as () => void);

                return id;
            }),
            jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(handle => void frames.delete(handle)),
            jest.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => pageHeight),
            jest.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(600)
        );
        scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) =>
            place(Math.min(options.top as number, Math.max(0, pageHeight - 600)))) as any);
        spies.push(scrollTo);
        setPageHeight(5000);
        place(0);
        scrollTo.mockClear();
    });

    afterEach(() => {
        History.configure({ scroll: false });
        spies.splice(0).forEach(spy => spy.mockRestore());
        document.body.innerHTML = '';
        window.history.replaceState(null, '', '/');
    });

    const goTo = (path: string, replace?: boolean) => act(() => History.goTo(path, replace));

    const goBack = async (delta = -1) => {
        const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
        window.history.go(delta);
        await popped;
    };

    const addTarget = (id: string, top: number) => {
        const element = document.createElement('div');
        element.id = id;
        element.scrollIntoView = jest.fn(() => place(top));
        document.body.appendChild(element);

        return element;
    };

    test('without the setting nothing changes', async () => {
        const restoration = window.history.scrollRestoration;
        goTo('/one');
        expect(window.history.state).toEqual({});
        place(700);
        goTo('/two');
        await goBack();
        runFrames();

        expect(scrollTo).not.toHaveBeenCalled();
        expect(window.scrollY).toBe(700);
        expect(window.history.scrollRestoration).toBe(restoration);
    });

    test('a new page opens at the top', () => {
        History.configure({ scroll: true });
        place(900);
        goTo('/one');
        runFrames();

        expect(window.scrollY).toBe(0);
    });

    test('replace keeps the position', () => {
        History.configure({ scroll: true });
        place(900);
        goTo('/one', true);
        runFrames();

        expect(window.scrollY).toBe(900);
        expect(scrollTo).not.toHaveBeenCalled();
    });

    test.each(['history', 'hash'] as const)('a fragment opens at the named element in %s mode', mode => {
        History.configure({ mode, scroll: true });
        addTarget('kancsó', 1200);
        goTo('/one#kancsó');
        runFrames();

        expect(window.scrollY).toBe(1200);
    });

    test('an element that appears later is still found, and the page waits at the top', () => {
        History.configure({ scroll: true });
        place(900);
        goTo('/one#late');
        runFrames();
        expect(window.scrollY).toBe(0);

        addTarget('late', 1500);
        runFrames();
        expect(window.scrollY).toBe(1500);
    });

    test('back and forward return to the earlier positions', async () => {
        History.configure({ scroll: true });
        place(900);
        goTo('/one');
        runFrames();
        place(300);
        await goBack();
        runFrames();
        expect(window.scrollY).toBe(900);

        await goBack(1);
        runFrames();
        expect(window.scrollY).toBe(300);
    });

    test('going back waits until the content is tall enough', async () => {
        History.configure({ scroll: true });
        place(3000);
        goTo('/one');
        runFrames();
        await goBack();
        setPageHeight(700);
        runFrames(50);
        expect(window.scrollY).toBeLessThanOrEqual(100);

        setPageHeight(5000);
        runFrames();
        expect(window.scrollY).toBe(3000);
    });

    test('it stops trying after the limit', async () => {
        History.configure({ scroll: true });
        place(3000);
        goTo('/one');
        runFrames();
        await goBack();
        setPageHeight(700);
        runFrames(200);
        expect(frames.size).toBe(0);

        const top = window.scrollY;
        setPageHeight(5000);
        runFrames(50);
        expect(window.scrollY).toBe(top);
    });

    test.each(['wheel', 'touchmove', 'keydown', 'mousedown'])('a %s of the visitor stops the restoration', async type => {
        History.configure({ scroll: true });
        place(3000);
        goTo('/one');
        runFrames();
        await goBack();
        setPageHeight(700);
        runFrames(5);
        window.dispatchEvent(new Event(type));
        place(40);
        setPageHeight(5000);
        runFrames(50);

        expect(window.scrollY).toBe(40);
    });

    test('any other scrolling after the arrival stops it too', async () => {
        History.configure({ scroll: true });
        place(3000);
        goTo('/one');
        runFrames();
        await goBack();
        runFrames(2);
        expect(window.scrollY).toBe(3000);

        place(2500);
        runFrames();
        expect(window.scrollY).toBe(2500);
    });

    test('leaving during the restoration keeps the position to restore', async () => {
        History.configure({ scroll: true });
        place(3000);
        goTo('/one');
        runFrames();
        await goBack();
        setPageHeight(700);
        runFrames(5);
        goTo('/two');
        setPageHeight(5000);
        runFrames();
        await goBack();
        runFrames();

        expect(window.scrollY).toBe(3000);
    });

    test('the position survives a reload', () => {
        History.configure({ scroll: true });
        place(1800);
        window.dispatchEvent(new Event('pagehide'));
        History.configure({ scroll: false });
        place(0);
        History.configure({ scroll: true });
        runFrames();

        expect(window.scrollY).toBe(1800);
    });

    test('switching it off gives the scroll position back to the browser', async () => {
        window.history.scrollRestoration = 'auto';
        History.configure({ scroll: true });
        expect(window.history.scrollRestoration).toBe('manual');
        expect(History.getConfig().scroll).toBe(true);

        History.configure({ scroll: false });
        place(900);
        goTo('/one');
        runFrames();
        await waitFor(() => expect(window.history.scrollRestoration).toBe('auto'));
        expect(window.scrollY).toBe(900);
    });
});
