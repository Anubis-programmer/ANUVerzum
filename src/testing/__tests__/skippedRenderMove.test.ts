import Anu from '../../index';
import { render, act } from '../index';

const h = Anu.createElement;

const log: string[] = [];

class Row extends Anu.Component<{ t: string; skip?: boolean }> {
    shouldComponentUpdate(nextProps: { skip?: boolean }) {
        return nextProps.skip === false;
    }

    componentDidMount() {
        log.push(`mount ${this.props.t}`);
    }

    componentDidUpdate() {
        log.push(`update ${this.props.t}`);
    }

    componentWillUnmount() {
        log.push(`unmount ${this.props.t}`);
    }

    render() {
        log.push(`render ${this.props.t}`);

        return h('li', {}, this.props.t);
    }
}

class PureRow extends Anu.PureComponent<{ t: string }> {
    render() {
        return h('li', {}, this.props.t);
    }
}

class PairRow extends Anu.Component<{ t: string }> {
    shouldComponentUpdate() {
        return false;
    }

    render() {
        return [h('dt', {}, this.props.t), h(Row, { t: this.props.t.toUpperCase() })];
    }
}

const list = (type: any, order: string, props: (t: string) => Record<string, any> = () => ({})) =>
    h(
        'ul',
        {},
        order.split('').map((t) => h(type, { key: t, t, ...props(t) }))
    );

const listOf = (container: Element) => container.querySelector('ul') as HTMLElement;

beforeEach(() => {
    log.length = 0;
});

describe('a keyed item whose render is skipped still moves', () => {
    test.each([
        ['shouldComponentUpdate', Row],
        ['PureComponent', PureRow]
    ])('%s: the existing nodes are reversed', (_name, type) => {
        const { container, rerender } = render(list(type, 'abc'));
        const ul = listOf(container);
        const [a, b, c] = Array.from(ul.children);

        rerender(list(type, 'cba'));

        expect(ul.textContent).toBe('cba');
        expect(Array.from(ul.children)).toEqual([c, b, a]);
    });

    test('render and the lifecycles are not called for a move', () => {
        const { rerender } = render(list(Row, 'abc'));
        log.length = 0;

        rerender(list(Row, 'cba'));

        expect(log).toEqual([]);
    });

    test('works when only some of the items skip their render', () => {
        const mixed = (order: string) => list(Row, order, (t) => ({ skip: t !== 'b' }));
        const { container, rerender } = render(mixed('abcd'));
        log.length = 0;

        rerender(mixed('dbca'));
        expect(listOf(container).textContent).toBe('dbca');

        rerender(mixed('acbd'));
        expect(listOf(container).textContent).toBe('acbd');
        expect(log).toEqual(['render b', 'update b', 'render b', 'update b']);
    });

    test('works when items are added and removed in the same step', () => {
        const { container, rerender } = render(list(Row, 'cba'));
        log.length = 0;

        rerender(list(Row, 'bxca'));
        expect(listOf(container).textContent).toBe('bxca');

        rerender(list(Row, 'ac'));
        expect(listOf(container).textContent).toBe('ac');
        expect(log.filter((entry) => !entry.includes(' x'))).toEqual(['unmount b']);
    });

    test('an item with several root elements moves with all of them, before the element after the list', () => {
        const tree = (order: string) =>
            h(
                'ul',
                {},
                order.split('').map((t) => h(PairRow, { key: t, t })),
                h('li', {}, '!')
            );
        const { container, rerender } = render(tree('abc'));
        const ul = listOf(container);
        const before = Array.from(ul.children);

        rerender(tree('cab'));

        expect(ul.textContent).toBe('cCaAbB!');
        expect(Array.from(ul.children)).toEqual([4, 5, 0, 1, 2, 3, 6].map((index) => before[index]));
    });

    test('a pending update inside a moved item is applied in the same pass', () => {
        const setters: Record<string, () => void> = {};
        let setOrder: (order: string) => void = () => {};

        class Counter extends Anu.Component<{ t: string }, { extra: boolean }> {
            state = { extra: false };

            render() {
                setters[this.props.t] = () => this.setState({ extra: true });

                return [this.state.extra && h('b', {}, '+'), h('i', {}, this.props.t)];
            }
        }

        class Shell extends Anu.Component<{ t: string }> {
            shouldComponentUpdate() {
                return false;
            }

            render() {
                return h(Counter, { t: this.props.t });
            }
        }

        class List extends Anu.Component<object, { order: string }> {
            state = { order: 'abc' };

            render() {
                setOrder = (order) => this.setState({ order });

                return list(Shell, this.state.order);
            }
        }

        const { container } = render(h(List, {}));

        act(() => {
            setOrder('cba');
            setters.a();
        });

        expect(listOf(container).textContent).toBe('cb+a');
    });

    test('random reorders of nested lists always give the order of the data', () => {
        let seed = 1;
        const random = (max: number) => {
            seed = (seed * 48271) % 2147483647;

            return seed % max;
        };
        const pick = (keys: string) => {
            const rest = keys.split('');
            const picked: string[] = [];

            while (rest.length > 0) {
                const [key] = rest.splice(random(rest.length), 1);

                if (random(4) > 0) {
                    picked.push(key);
                }
            }

            return picked.join('');
        };

        class Group extends Anu.Component<{ t: string; items: string }> {
            shouldComponentUpdate(nextProps: { items: string }) {
                return nextProps.items !== this.props.items;
            }

            render() {
                return this.props.items.split('').map((t) => h(t < 'd' ? PureRow : 'li', { key: t, t }, t));
            }
        }

        const items: Record<string, string> = { x: 'abcdef', y: 'abcdef', z: 'abcdef' };
        const tree = (order: string) => list(Group, order, (t) => ({ items: items[t] }));
        const { container, rerender } = render(tree('xyz'));

        for (let run = 0; run < 300; run++) {
            const order = pick('xyz');

            if (random(2) === 0) {
                items['xyz'[random(3)]] = pick('abcdef');
            }

            rerender(tree(order));

            expect(listOf(container).textContent).toBe(
                order
                    .split('')
                    .map((t) => items[t])
                    .join('')
            );
        }
    });
});
