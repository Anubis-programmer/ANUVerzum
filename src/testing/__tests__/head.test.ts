import Anu from '../../index';
import { act, fireEvent, render, waitFor } from '../index';

const { Head, History, createElement: h } = Anu;

const descriptions = (): (string | null)[] =>
    Array.from(document.head.querySelectorAll('meta[name="description" i]')).map(tag => tag.getAttribute('content'));

const page = (title: string, description?: string) => () => h(Head, { title, description });

const routes = () =>
    h(
        'div',
        {},
        h(History.Link, { to: '/b' }, 'to b'),
        h(History.Route, { path: '/a', exact: true, render: page('A', 'about a') }),
        h(History.Route, { path: '/b', exact: true, render: page('B', 'about b') })
    );

beforeEach(() => {
    document.head.innerHTML = '<title>Server title</title>';
    window.history.replaceState(null, '', '/a');
});

describe('Anu.Head', () => {
    test('sets the title and creates one description tag, rendering nothing', () => {
        const { container } = render(h(Head, { title: 'Page', description: 'Text' }));

        expect(document.title).toBe('Page');
        expect(descriptions()).toEqual(['Text']);
        expect(container.childNodes).toHaveLength(0);
    });

    test('follows Link, goTo and the back button', async () => {
        const { getByText } = render(routes());
        expect([document.title, descriptions()]).toEqual(['A', ['about a']]);

        fireEvent.click(getByText('to b'));
        expect([document.title, descriptions()]).toEqual(['B', ['about b']]);

        act(() => History.goTo('/a'));
        expect([document.title, descriptions()]).toEqual(['A', ['about a']]);

        window.history.back();
        await waitFor(() => expect(document.title).toBe('B'));
        expect(descriptions()).toEqual(['about b']);
    });

    test.each(['description', 'Description'])('updates a server tag named %p instead of duplicating it', name => {
        document.head.innerHTML += `<meta name="${name}" content="from server">`;
        const tag = document.head.querySelector('meta');
        const { unmount } = render(h(Head, { description: 'from page' }));

        expect(descriptions()).toEqual(['from page']);
        expect(document.head.querySelector('meta')).toBe(tag);

        unmount();
        expect(descriptions()).toEqual(['from server']);
    });

    test('unmounting restores the original title and removes a created tag', () => {
        const { unmount } = render(h(Head, { title: 'Page', description: 'Text' }));
        unmount();

        expect(document.title).toBe('Server title');
        expect(descriptions()).toEqual([]);
    });

    test('the last mounted wins, field by field, and unmounting falls back to the one still mounted', () => {
        const app = (inner: boolean) =>
            h(
                'div',
                {},
                h(Head, { key: 'outer', title: 'Outer', description: 'outer text' }),
                inner ? h(Head, { key: 'inner', title: 'Inner' }) : null
            );
        const { rerender, unmount } = render(app(true));
        expect([document.title, descriptions()]).toEqual(['Inner', ['outer text']]);

        rerender(app(false));
        expect([document.title, descriptions()]).toEqual(['Outer', ['outer text']]);

        rerender(app(true));
        expect(document.title).toBe('Inner');

        unmount();
        expect([document.title, descriptions()]).toEqual(['Server title', []]);
    });

    test('unmounting an earlier one keeps the values of the last one', () => {
        const app = (outer: boolean) =>
            h('div', {}, outer ? h(Head, { key: 'outer', title: 'Outer' }) : null, h(Head, { key: 'inner', title: 'Inner' }));
        const { rerender } = render(app(true));
        rerender(app(false));

        expect(document.title).toBe('Inner');
    });

    test('changed props are applied and a removed prop is restored', () => {
        const { rerender } = render(h(Head, { title: 'One', description: 'Text' }));
        rerender(h(Head, { title: 'Two' }));

        expect([document.title, descriptions()]).toEqual(['Two', []]);
    });

    test('an updated outer component does not override the inner one', () => {
        const app = (title: string) => h('div', {}, h(Head, { title }), h(Head, { title: 'Inner' }));
        const { rerender } = render(app('Outer'));
        rerender(app('Changed'));

        expect(document.title).toBe('Inner');
    });

    test('values are set as text and cannot inject HTML', () => {
        const attack = '</title>"><script>window.hacked = true</script><img src=x>';
        render(h(Head, { title: attack, description: attack }));

        expect(document.title).toBe(attack);
        expect(descriptions()).toEqual([attack]);
        expect(document.querySelector('script, img')).toBeNull();
        expect(document.head.children).toHaveLength(2);
    });
});
