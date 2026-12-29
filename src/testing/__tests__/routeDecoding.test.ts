import Anu from '../../index';
import { act, render } from '../index';

const { History, createElement: h } = Anu;

describe.each(['history', 'hash'] as const)('encoded paths in %s mode', mode => {
    const open = (path: string) => window.history.replaceState(null, '', mode === 'hash' ? `/#${path}` : path);

    beforeEach(() => History.configure({ mode }));
    afterEach(() => window.history.replaceState(null, '', '/'));

    const nev = (path: string, pattern = '/forma/:nev') => {
        open(path);

        return History.matchPath(pattern)?.params.nev;
    };

    test('an accented parameter is decoded', () => {
        expect(nev('/forma/kancsó')).toBe('kancsó');
        expect(nev('/forma/kancs%c3%b3')).toBe('kancsó');
        expect(nev('/forma/k%C3%A9k%20kancs%C3%B3')).toBe('kék kancsó');
    });

    test.each(['/forma/kancsó', '/forma/kancs%C3%B3', '/forma/kancs%c3%b3'])('the route %s matches the accented page', path => {
        open('/forma/kancsó');

        expect(History.matchPath(path, { exact: true })).toEqual({
            path,
            url: '/forma/kancs%C3%B3',
            isExact: true,
            params: {}
        });
        expect(History.matchPath('/forma/kancs')).toBeNull();
    });

    test('an encoded slash stays part of its parameter', () => {
        expect(nev('/forma/a%2Fb')).toBe('a/b');
        expect(History.matchPath('/forma/a/b')).toBeNull();
        expect(History.matchPath('/forma/:nev', { exact: true })).toMatchObject({ url: '/forma/a%2Fb', isExact: true });
        expect(nev('/forma/a%2Fb/reszlet', '/forma/:nev/reszlet')).toBe('a/b');
    });

    test('a malformed value does not throw and is used as raw text', () => {
        expect(nev('/forma/%E0%A4%A')).toBe('%E0%A4%A');
        expect(nev('/forma/100%')).toBe('100%');
        expect(nev('/k%C3%A9k/%E0%A4%A', '/kék/:nev')).toBe('%E0%A4%A');
    });

    test('parameters are decoded exactly once', () => {
        expect(nev('/forma/%2541')).toBe('%41');
        expect(nev('/forma/100%25')).toBe('100%');
        expect(nev('/forma/%252F')).toBe('%2F');
    });

    test('a splat is decoded segment by segment', () => {
        open('/fajlok/k%C3%A9k/%E0%A4%A/c.txt');

        expect(History.matchPath('/fajlok/*')?.params).toEqual({ '*': 'kék/%E0%A4%A/c.txt' });
    });

    test('url is the matched part of the browser path', () => {
        open('/forma/kancs%c3%b3/a%2Fb/x/');

        expect(History.matchPath('/')?.url).toBe('/');
        expect(History.matchPath('/forma/:nev')?.url).toBe('/forma/kancs%c3%b3');
        expect(History.matchPath('/forma/:nev/:b')).toMatchObject({ url: '/forma/kancs%c3%b3/a%2Fb', isExact: false });
        expect(History.matchPath('/forma/:nev/:b/x', { exact: true })).toMatchObject({
            url: '/forma/kancs%c3%b3/a%2Fb/x/',
            isExact: true
        });
    });

    test('special characters in a route are literal', () => {
        open('/a.b/c+d/@e/(f)');

        expect(History.matchPath('/a.b/c+d/@e/(f)', { exact: true })).not.toBeNull();
        expect(History.matchPath('/a-b/c+d')).toBeNull();
    });

    test('an accented basename is stripped', () => {
        History.configure({ basename: '/kerámia bolt' });
        open('/ker%C3%A1mia%20bolt/forma/kancs%C3%B3');

        expect(History.getCurrentPath()).toBe('/forma/kancs%C3%B3');
        expect(History.matchPath('/forma/:nev')?.params).toEqual({ nev: 'kancsó' });

        open('/ker%C3%A1mia%20bolt');
        expect(History.getCurrentPath()).toBe('/');

        open('/ker%C3%A1mia%20boltok/x');
        expect(History.getCurrentPath()).toBe('/ker%C3%A1mia%20boltok/x');
    });

    test('Route, Switch and getRouteParams give decoded values', () => {
        const show = ({ match }: any) => h('p', {}, match.params.nev || 'fix');
        const { container } = render(
            h(
                History.Switch,
                {},
                h(History.Route, { path: '/forma/tál', render: show }),
                h(History.Route, { path: '/forma/:nev', render: show })
            )
        );

        act(() => History.goTo('/forma/tál'));
        expect(container.textContent).toBe('fix');

        act(() => History.goTo('/forma/kancsó'));
        expect(container.textContent).toBe('kancsó');
        expect(History.getRouteParams('nev')).toBe('kancsó');
    });
});
