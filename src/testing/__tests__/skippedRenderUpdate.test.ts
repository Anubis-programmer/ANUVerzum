import Anu from '../../index';
import { render, act } from '../index';
import { installSyncScheduler, uninstallSyncScheduler } from '../act';

const h = Anu.createElement;

let log: string[] = [];
const instances: Record<string, any> = {};

class Box extends Anu.Component<{ name: string; [key: string]: any }, { n: number }> {
    state = { n: 0 };

    componentDidMount() {
        instances[this.props.name] = this;
    }

    componentDidUpdate(prevProps: any, prevState: any) {
        log.push(`did ${this.props.name}`);
        instances[this.props.name].previous = { prevProps, prevState };
    }

    render() {
        log.push(`render ${this.props.name}`);

        return h('div', {}, this.props.children);
    }
}

const bump = (name: string) => act(() => instances[name].setState(({ n }: { n: number }) => ({ n: n + 1 })));

beforeEach(() => {
    log = [];
});

describe('componentDidUpdate is called only after a render of the component', () => {
    test.each(['leaf', 'mid', 'top'])('setState in %s', (name) => {
        render(h(Box, { name: 'top' }, h(Box, { name: 'mid' }, h(Box, { name: 'leaf' }))));
        log = [];

        bump(name);

        expect(log).toEqual([`render ${name}`, `did ${name}`]);
        expect(instances[name].previous.prevState).toEqual({ n: 0 });
        expect(instances[name].previous.prevProps).toBe(instances[name].props);
    });

    test('a component that receives a new element still gets the call', () => {
        class Parent extends Anu.Component<object, { n: number }> {
            state = { n: 0 };

            componentDidMount() {
                instances.parent = this;
            }

            render() {
                return h(Box, { name: 'child', value: this.state.n });
            }
        }

        render(h(Parent, {}));
        log = [];

        bump('parent');

        expect(log).toEqual(['render child', 'did child']);
        expect(instances.child.previous.prevProps.value).toBe(0);
    });

    test('an unchanged element moves in a keyed list without the call', () => {
        const items: Record<string, any> = {};
        'abc'.split('').forEach((name) => {
            items[name] = h(Box, { key: name, name }, name);
        });
        const tree = (order: string) =>
            h(
                'section',
                {},
                order.split('').map((name) => items[name])
            );
        const { container, rerender } = render(tree('abc'));
        const section = container.querySelector('section') as Element;
        const [a, b, c] = Array.from(section.children);
        log = [];

        rerender(tree('cba'));

        expect(Array.from(section.children)).toEqual([c, b, a]);
        expect(log).toEqual([]);
    });

    test('a skipped and moved error boundary that shows its fallback gets the call', () => {
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

        class Boundary extends Anu.Component<Record<string, any>, { failed: boolean }> {
            static getDerivedStateFromError() {
                return { failed: true };
            }

            state = { failed: false };

            componentDidUpdate(_prevProps: any, prevState: { failed: boolean }) {
                log.push(`did boundary ${prevState.failed}`);
            }

            render() {
                return this.state.failed ? h('p', {}, 'fallback') : this.props.children;
            }
        }

        class Fragile extends Anu.Component<object, { broken: boolean }> {
            state = { broken: false };

            componentDidMount() {
                instances.fragile = this;
            }

            render() {
                if (this.state.broken) {
                    throw new Error('broken');
                }

                return h('p', {}, 'ok');
            }
        }

        const first = h(Boundary, { key: 'first' }, h(Fragile, {}));
        const second = h('p', { key: 'second' }, 'second');

        class List extends Anu.Component<object, { reversed: boolean }> {
            state = { reversed: false };

            componentDidMount() {
                instances.list = this;
            }

            render() {
                return h('section', {}, this.state.reversed ? [second, first] : [first, second]);
            }
        }

        const { container } = render(h(List, {}));
        uninstallSyncScheduler();
        act(() => {
            instances.list.setState({ reversed: true });
            instances.fragile.setState({ broken: true });
        });
        installSyncScheduler();

        expect(container.querySelector('section')?.textContent).toBe('secondfallback');
        expect(log).toEqual(['did boundary false']);
        consoleError.mockRestore();
    });
});

describe('subscribers below a skipped component are still updated', () => {
    test('Connector', () => {
        const store = Anu.store.createStore(
            (state: any = { n: 0 }, action: any) => (action.type === 'add' ? { n: state.n + 1 } : state),
            { n: 0 }
        );
        const View = ({ n, children }: any) => h('p', {}, `${n}`, children);
        const Outer = Anu.Connector.connect(() => ({}))(((props: any) => h('div', {}, props.children)) as any);
        const Inner = Anu.Connector.connect((state: any) => ({ n: state.n }))(View as any);
        const { container } = render(
            h(Anu.Connector.Provider, { store }, h(Box, { name: 'skipped' }, h(Outer, {}, h(Inner, {}, h(Inner, {})))))
        );
        log = [];

        act(() => store.dispatch({ type: 'add' }));
        act(() => store.dispatch({ type: 'add' }));

        expect(container.textContent).toBe('22');
        expect(log).toEqual([]);
    });

    test('Context', () => {
        const { Provider, Consumer } = Anu.createContext({ value: 0 });
        const content = h(
            Box,
            { name: 'skipped' },
            h(Consumer, {}, ({ value }: any) => h('p', {}, `${value.value}`))
        );
        const { container, rerender } = render(h(Provider, { value: 1 }, content));
        log = [];

        rerender(h(Provider, { value: 2 }, content));
        expect(container.textContent).toBe('2');

        rerender(h(Provider, { value: 3 }, content));
        expect(container.textContent).toBe('3');
        expect(log).toEqual([]);
    });
});
