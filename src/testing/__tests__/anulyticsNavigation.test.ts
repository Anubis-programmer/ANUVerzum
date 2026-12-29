import Anu from '../../index';
import { act, fireEvent, render, waitFor } from '../index';

const { Anulytics, History, createElement: h } = Anu;

describe('Anulytics navigation events', () => {
    let postSpy: jest.SpyInstance;

    beforeEach(() => {
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        window.history.replaceState(null, '', '/start');
        History.configure({ mode: 'history' });
    });

    afterEach(() => {
        postSpy.mockRestore();
        window.history.replaceState(null, '', '/');
    });

    const start = (...children: any[]) =>
        render(
            h(
                Anulytics.Provider,
                {
                    enabled: true,
                    batchSize: 1,
                    events: ['navigation'],
                    analyticsUrl: '/analytics',
                    onSuccess: () => {},
                    onFail: () => {}
                },
                ...children
            )
        );

    const paths = (): string[] => postSpy.mock.calls.map(([, [body]]) => body.navigation.eventType);

    const settle = () => new Promise(resolve => setTimeout(resolve, 50));

    const traverse = async (delta: number) => {
        const sent = paths().length;
        window.history.go(delta);
        await waitFor(() => expect(paths().length).toBeGreaterThan(sent));
        await settle();
    };

    const goTo = (path: string, replace?: boolean) => act(() => History.goTo(path, replace));

    test('back and forward send one event each', async () => {
        start();
        goTo('/one');
        goTo('/two');
        await traverse(-1);
        await traverse(1);

        expect(paths()).toEqual(['/one', '/two', '/one', '/two']);
    });

    test('are sent once, however many routes and subscribers there are', async () => {
        const unsubscribe = History.subscribe(() => {});
        start(
            h(History.Route, { path: '/one', render: () => null }),
            h(History.Switch, {}, h(History.Route, { path: '/two', render: () => null }))
        );
        goTo('/one');
        goTo('/two');
        await traverse(-1);
        unsubscribe();

        expect(paths()).toEqual(['/one', '/two', '/one']);
    });

    test('a popstate event alone is enough', () => {
        start();
        window.dispatchEvent(new PopStateEvent('popstate'));

        expect(paths()).toEqual(['/start']);
    });

    test('Link and goTo send exactly one event, replace too', async () => {
        const { getByText } = start(h(History.Link, { to: '/link' }, 'go'));
        fireEvent.click(getByText('go'));
        goTo('/push');
        goTo('/replace', true);
        await settle();

        expect(paths()).toEqual(['/link', '/push', '/replace']);
    });

    test('in hash mode every navigation sends one event, though the browser fires two', async () => {
        const fired: string[] = [];
        const log = ({ type }: Event) => fired.push(type);
        window.addEventListener('popstate', log);
        window.addEventListener('hashchange', log);
        History.configure({ mode: 'hash' });
        start();
        goTo('/one');
        goTo('/two?email=x');
        await traverse(-1);
        await traverse(1);
        window.removeEventListener('popstate', log);
        window.removeEventListener('hashchange', log);

        expect(fired).toEqual(['popstate', 'hashchange', 'popstate', 'hashchange']);
        expect(paths()).toEqual(['/one', '/two', '/one', '/two']);
    });

    test('in hash mode an edited fragment sends one event', async () => {
        History.configure({ mode: 'hash' });
        start();
        window.location.hash = '#/typed';
        await waitFor(() => expect(paths()).toHaveLength(1));
        await settle();

        expect(paths()).toEqual(['/typed']);
    });

    test('in history mode a jump to an anchor on the same page is not a navigation', async () => {
        start();
        goTo('/page');
        window.location.hash = '#section';
        await settle();
        window.history.back();
        await settle();

        expect(paths()).toEqual(['/page']);
    });

    test('a repeated click on the same anchor is not a navigation either', () => {
        start();
        goTo('/page#section');
        window.history.replaceState(null, '', '/page#section');
        window.dispatchEvent(new PopStateEvent('popstate'));

        expect(paths()).toEqual(['/page']);
    });

    test.each<['history' | 'hash']>([['history'], ['hash']])('the query and the fragment are not sent in %s mode', async mode => {
        History.configure({ mode });
        start();
        goTo('/one?email=x');
        goTo('/two?email=x#part');
        goTo('?email=x');
        await traverse(-2);

        expect(JSON.stringify(postSpy.mock.calls)).not.toMatch(/email|part/);
        expect(paths()[0]).toBe('/one');
        expect(paths()[1]).toBe('/two');
        expect(paths()[3]).toBe('/one');
    });

    test('the path is relative to the basename', async () => {
        History.configure({ basename: '/app' });
        start();
        goTo('/one');
        goTo('/two');
        await traverse(-1);

        expect(paths()).toEqual(['/one', '/two', '/one']);
    });
});
