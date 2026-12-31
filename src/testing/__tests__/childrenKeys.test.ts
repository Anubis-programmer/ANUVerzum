import Anu from '../../index';
import { render, act } from '../index';

const h = Anu.createElement;
const { Children, cloneElement, isValidElement } = Anu;

const log: string[] = [];

class Field extends Anu.Component<Record<string, any>> {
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

const list = (...keys: string[]) => keys.map((key) => h('p', { key }, key));

const keysOf = (children: any[]) => children.map((child) => (isValidElement(child) ? child.key : child));

beforeEach(() => {
    log.length = 0;
});

describe('a component that renders processed children keeps them', () => {
    const shells: Array<[string, (props: any) => any]> = [
        ['toArray', ({ children }) => h('div', {}, Children.toArray(children))],
        [
            'map returning the child',
            ({ children }) =>
                h(
                    'div',
                    {},
                    Children.map(children, (child) => child)
                )
        ],
        [
            'map returning a clone',
            ({ children }) =>
                h(
                    'div',
                    {},
                    Children.map(children, (child) =>
                        isValidElement(child) ? cloneElement(child, { title: 't' }) : child
                    )
                )
        ],
        [
            'map returning a wrapper',
            ({ children }) =>
                h(
                    'ul',
                    {},
                    Children.map(children, (child) => h('li', {}, child))
                )
        ],
        ['toArray of toArray', ({ children }) => h('div', {}, Children.toArray(Children.toArray(children)))]
    ];

    const siblings: Array<[string, any, any]> = [
        ['false / element', false, h('p', {}, 'x')],
        ['null / element', null, h('p', {}, 'x')],
        ['empty / filled keyed list', [], list('a', 'b')],
        ['shorter / longer unkeyed list', [h('p', {}, 'x')], [h('p', {}, 'x'), h('p', {}, 'y')]]
    ];

    describe.each(shells)('%s', (_shell, Shell) => {
        test.each(siblings)('%s', (_sibling, before, after) => {
            const tree = (sibling: any) => h(Shell, {}, sibling, h(Field, {}));
            const { getByTestId, rerender } = render(tree(before));
            const input = getByTestId('field') as HTMLInputElement;
            input.value = 'typed';
            input.focus();

            [after, before, after].forEach((sibling) => {
                rerender(tree(sibling));

                expect(getByTestId('field')).toBe(input);
                expect(input.value).toBe('typed');
                expect(document.activeElement).toBe(input);
            });

            expect(log).toEqual(['mount']);
        });
    });
});

describe('keys of the returned elements', () => {
    const children = [false, h('i', {}), h('b', { key: 'a' }), 'text', [h('u', {}), h('s', { key: 'a' })]];

    test('toArray gives every element its place and leaves texts as they are', () => {
        expect(keysOf(Children.toArray(children))).toEqual(['1', '$a', 'text', '4/0', '4/$a']);
    });

    test('map does the same when the result has no new key', () => {
        expect(keysOf(Children.map(children, (child) => child))).toEqual(['1', '$a', 'text', '4/0', '4/$a']);
    });

    test('map puts a new key of the result before the place', () => {
        const result = Children.map([h('i', {}), h('b', { key: 'a' })], () => h('p', { key: 'own' }));

        expect(keysOf(result)).toEqual(['own/0', 'own/$a']);
    });

    test('map passes the original child to the callback and returns other values unchanged', () => {
        const child = h('b', { key: 'a' });
        const value = { id: 1 };

        const result = Children.map([null, child], (received, index) => {
            expect(received).toBe(child);
            expect(index).toBe(0);

            return value;
        });

        expect(result[0]).toBe(value);
    });

    test('the original elements are not changed', () => {
        const child = h('b', { key: 'a' });

        Children.toArray([child]);
        Children.map([child], (received) => received);

        expect(child.key).toBe('a');
    });
});

describe('Switch does not key the selected route by its place', () => {
    test('two routes with the same component share the instance', () => {
        window.history.pushState(null, '', '/first');
        const { getByTestId } = render(
            h(
                Anu.History.Switch,
                {},
                h(Anu.History.Route, { path: '/first', component: Field }),
                h(Anu.History.Route, { path: '/second', component: Field })
            )
        );
        const input = getByTestId('field');

        act(() => Anu.History.goTo('/second'));

        expect(getByTestId('field')).toBe(input);
        expect(log).toEqual(['mount']);
    });
});
