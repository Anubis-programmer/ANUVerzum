import Anu from '../../index';
import { render, act } from '../index';

const h = Anu.createElement;

const log: string[] = [];

class Field extends Anu.Component<{ label?: string }> {
    componentDidMount() {
        log.push('mount');
    }

    componentWillUnmount() {
        log.push('unmount');
    }

    render() {
        return h('input', { 'data-testid': 'field' });
    }
}

const Text = () => h('p', {}, 'text');
const { Provider: ContextProvider } = Anu.createContext({ value: 1 });
const store = Anu.store.createStore((state: { n: number } = { n: 0 }) => state, { n: 0 });

const list = (...keys: string[]) => keys.map((key) => h('p', { key }, key));

const childTexts = (parent: Element): string[] =>
    Array.from(parent.children).map((child) => (child.tagName === 'INPUT' ? 'input' : (child.textContent ?? '')));

beforeEach(() => {
    log.length = 0;
});

describe('a child keeps its place when a sibling before it appears or disappears', () => {
    const wrappers: Array<[string, (...children: any[]) => any]> = [
        ['a host element', (...children) => h('div', {}, ...children)],
        ['Fragment', (...children) => h('div', {}, h(Anu.Fragment, {}, ...children))],
        ['a context Provider', (...children) => h('div', {}, h(ContextProvider, { value: 1 }, ...children))],
        ['Connector.Provider', (...children) => h('div', {}, h(Anu.Connector.Provider, { store }, ...children))],
        [
            'Anulytics.Provider',
            (...children) => h('div', {}, h(Anu.Anulytics.Provider, { analyticsUrl: '/a', enabled: false }, ...children))
        ],
        [
            'an enabled Feature.Toggle',
            (...children) =>
                h(
                    'div',
                    {},
                    h(Anu.Feature.Provider, { features: { on: true } }, h(Anu.Feature.Toggle, { name: 'on' }, ...children))
                )
        ],
        [
            'the Fragment default of a Feature.Toggle',
            (...children) =>
                h(
                    'div',
                    {},
                    h(
                        Anu.Feature.Provider,
                        { features: {} },
                        h(Anu.Feature.Toggle, { name: 'off', defaultComponent: h(Anu.Fragment, {}, ...children) })
                    )
                )
        ],
        ['a portal', (...children) => h('div', {}, Anu.createPortal(children, document.body))]
    ];

    const siblings: Array<[string, any, any]> = [
        ['false / element', false, h('p', {}, 'x')],
        ['null / element', null, h('p', {}, 'x')],
        ['undefined / component', undefined, h(Text, {})],
        ['empty / filled keyed list', [], list('a', 'b')],
        ['shorter / longer keyed list', list('a'), list('b', 'a', 'c')],
        ['shorter / longer unkeyed list', [h('p', {}, 'x')], [h('p', {}, 'x'), h('p', {}, 'y')]]
    ];

    describe.each(wrappers)('inside %s', (_wrapper, wrap) => {
        test.each(siblings)('%s', (_sibling, before, after) => {
            const tree = (sibling: any) => wrap(sibling, h(Field, {}));
            const findField = () => document.querySelector('[data-testid="field"]') as HTMLInputElement;
            const { rerender } = render(tree(before));
            const input = findField();
            const parent = input.parentElement as HTMLElement;
            input.value = 'typed';
            input.focus();

            [after, before, after].forEach((sibling) => {
                rerender(tree(sibling));

                expect(findField()).toBe(input);
                expect(input.value).toBe('typed');
                expect(document.activeElement).toBe(input);
                expect(parent.lastElementChild).toBe(input);
            });

            expect(log).toEqual(['mount']);
        });
    });
});

describe('the place of a child', () => {
    test('a lone child is kept when siblings are added after it', () => {
        const tree = (...children: any[]) => h('div', {}, ...children);
        const { getByTestId, rerender } = render(tree(h(Field, {})));
        const input = getByTestId('field');

        rerender(tree(h(Field, {}), h('p', {}, 'x')));
        expect(getByTestId('field')).toBe(input);

        rerender(tree(h(Field, {})));
        expect(getByTestId('field')).toBe(input);
    });

    test('a lone keyed child is kept when siblings are added around it', () => {
        const tree = (...children: any[]) => h('div', {}, ...children);
        const { getByTestId, rerender } = render(tree(h(Field, { key: 'f' })));
        const input = getByTestId('field');

        rerender(tree(h('p', { key: 'a' }, 'x'), h(Field, { key: 'f' })));

        expect(getByTestId('field')).toBe(input);
    });

    test('a component that returns one element or an array keeps the first element', () => {
        const Form = ({ hint }: { hint: boolean }) => (hint ? [h(Field, {}), h('p', {}, 'hint')] : h(Field, {}));
        const { getByTestId, rerender } = render(h('div', {}, h(Form, { hint: false })));
        const input = getByTestId('field');

        rerender(h('div', {}, h(Form, { hint: true })));

        expect(getByTestId('field')).toBe(input);
    });

    test('elements of different types in one place replace each other in order', () => {
        const tree = (on: boolean) => h('div', {}, h('b', {}, '1'), on ? h('p', {}, '2') : h('i', {}, '3'), h(Field, {}));
        const { container, rerender } = render(tree(true));
        const parent = container.firstElementChild as Element;

        rerender(tree(false));
        expect(childTexts(parent)).toEqual(['1', '3', 'input']);

        rerender(tree(true));
        expect(childTexts(parent)).toEqual(['1', '2', 'input']);
        expect(log).toEqual(['mount']);
    });

    test('equal keys in different nested arrays do not collide', () => {
        const tree = (first: string[], second: string[]) => h('div', {}, list(...first), list(...second));
        const { container, rerender } = render(tree(['a', 'b'], ['a', 'b']));
        const parent = container.firstElementChild as Element;
        const [a1, b1, a2, b2] = Array.from(parent.children);

        rerender(tree(['b', 'a'], ['a', 'b']));
        expect(Array.from(parent.children)).toEqual([b1, a1, a2, b2]);

        rerender(tree([], ['b']));
        expect(Array.from(parent.children)).toEqual([b2]);
    });

    test('a key that looks like a position does not collide with an unkeyed child', () => {
        const tree = (text: string) => h('div', {}, h('p', {}, text), h('p', { key: '0' }, 'keyed'));
        const { container, rerender } = render(tree('a'));
        const parent = container.firstElementChild as Element;
        const before = Array.from(parent.children);

        rerender(tree('b'));

        expect(Array.from(parent.children)).toEqual(before);
        expect(childTexts(parent)).toEqual(['b', 'keyed']);
    });

    test('survives a skipped render of the parent', () => {
        let setError: (error: boolean) => void = () => {};

        class Form extends Anu.Component<Record<string, any>, { error: boolean }> {
            state = { error: false };

            shouldComponentUpdate(_nextProps: any, nextState: { error: boolean }) {
                return nextState.error !== this.state.error;
            }

            render() {
                setError = (error) => this.setState({ error });

                return h('div', {}, this.state.error && h('p', {}, 'error'), h(Field, {}));
            }
        }

        const tree = () => h('section', {}, h(Form, {}));
        const { container, getByTestId, rerender } = render(tree());
        const input = getByTestId('field');

        [true, false, true].forEach((error) => {
            rerender(tree());
            act(() => setError(error));

            expect(getByTestId('field')).toBe(input);
            expect(childTexts(container.querySelector('div > section > div') as Element)).toEqual(
                error ? ['error', 'input'] : ['input']
            );
        });

        expect(log).toEqual(['mount']);
    });

    test('survives a skipped render of a component that returns the children itself', () => {
        let setError: (error: boolean) => void = () => {};

        class Form extends Anu.PureComponent<Record<string, any>, { error: boolean }> {
            state = { error: false };

            render() {
                setError = (error) => this.setState({ error });

                return [this.state.error && h('p', {}, 'error'), h(Field, {})];
            }
        }

        const tree = () => h('div', {}, h(Form, {}));
        const { container, getByTestId, rerender } = render(tree());
        const input = getByTestId('field');

        rerender(tree());
        act(() => setError(true));

        expect(getByTestId('field')).toBe(input);
        expect(childTexts(container.firstElementChild as Element)).toEqual(['error', 'input']);
    });
});
