import Anu from '../../index';
import { act, render } from '../index';

const { History, createElement: h } = Anu;

const route = (path: string, exact = false) =>
    h(History.Route, {
        path,
        exact,
        render: ({ match }: any) => h('p', {}, `${path} ${JSON.stringify(match.params)}`)
    });

describe.each(['history', 'hash'] as const)('routes and the query string in %s mode', mode => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/');
        History.configure({ mode });
    });

    afterEach(() => window.history.replaceState(null, '', '/'));

    const show = (to: string, ...routes: any[]): string | null => {
        const { container } = render(h('div', {}, ...routes));
        act(() => History.goTo(to));

        return container.textContent;
    };

    test.each(['/one?x=1', '/one?x=/two', '/one?x=1#part', '/one#part'])('%s matches /one', to => {
        expect(show(to, route('/one', true), route('/two'))).toBe('/one {}');
        expect(History.getCurrentPath()).toBe('/one');
        expect(History.matchPath('/one', { exact: true })).toMatchObject({ url: '/one', isExact: true });
    });

    test('params and splats do not contain the query string', () => {
        expect(show('/users/42?tab=a', route('/users/:id'))).toBe('/users/:id {"id":"42"}');
        expect(show('/files/a/b?tab=a', route('/files/*'))).toBe('/files/* {"*":"a/b"}');
    });

    test('a query string on the root path keeps the root route', () => {
        expect(show('/?x=1', route('/', true))).toBe('/ {}');
    });

    test('works in a Switch and with a basename', () => {
        History.configure({ basename: '/app' });

        expect(show('/one?x=1', h(History.Switch, {}, route('/one', true), route('*')))).toBe('/one {}');
        expect(show('?x=1', route('/', true))).toBe('/ {}');
    });

    test('subscribers get the path, and the query string stays in the URL', () => {
        const listener = jest.fn();
        const unsubscribe = History.subscribe(listener);
        act(() => History.goTo('/one?x=1'));
        unsubscribe();

        expect(listener).toHaveBeenCalledWith('/one');
        expect(window.location.href).toContain('/one?x=1');
    });
});
