import Anu from '../../index';
import { act, render } from '../index';

const { Anulytics, History, createElement: h } = Anu;

describe('Anulytics bot filter', () => {
    let postSpy: jest.SpyInstance;
    let visibility: jest.SpyInstance;

    const setWebdriver = (value: boolean) =>
        Object.defineProperty(window.navigator, 'webdriver', { value, configurable: true });

    beforeEach(() => {
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        window.matchMedia = jest.fn(() => ({ matches: false })) as any;
        window.history.replaceState(null, '', '/');
    });

    afterEach(() => {
        postSpy.mockRestore();
        visibility.mockRestore();
        delete (window.navigator as any).webdriver;
        delete (window as any).Cypress;
    });

    const fireAll = (props: Record<string, any> = {}): string[] => {
        render(
            h(Anulytics.Provider, {
                enabled: true,
                batchSize: 1,
                analyticsUrl: '/analytics',
                onSuccess: () => {},
                onFail: () => {},
                ...props
            })
        );
        Anu.store.createStore((state = {}) => state, {}).dispatch({ type: 'a' });
        Anulytics.trackEvent({ type: 'click' });
        act(() => History.goTo('/next'));
        visibility.mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));

        return postSpy.mock.calls.map(([, [body]]) => Object.keys(body)[2]);
    };

    const ALL = ['initialization', 'stateChange', 'userAction', 'navigation', 'pageLeave'];

    test('sends no event of any type with navigator.webdriver', () => {
        setWebdriver(true);

        expect(fireAll()).toEqual([]);
    });

    test('sends no event in a browser driven by Cypress', () => {
        (window as any).Cypress = {};

        expect(fireAll()).toEqual([]);
    });

    test('sends every type for a normal visitor', () => {
        setWebdriver(false);

        expect(fireAll()).toEqual(ALL);
    });

    test('trackBots switches the filter off', () => {
        setWebdriver(true);

        expect(fireAll({ trackBots: true })).toEqual(ALL);
    });

    test('trackBots does not replace enabled or events', () => {
        setWebdriver(true);

        expect(fireAll({ trackBots: true, enabled: false })).toEqual([]);
        expect(fireAll({ trackBots: true, events: ['navigation'] })).toEqual(['navigation']);
    });
});
