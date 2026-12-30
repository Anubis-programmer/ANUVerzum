import Anu, { Component } from '../../index';
import { unmountComponentAtNode } from '../../core/reconciler';
import { installSyncScheduler, uninstallSyncScheduler } from '../act';

const h = Anu.createElement;

const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
};

type CounterProps = { name: string; log?: string[]; onUnmount?: () => void };
type CounterState = { a: number; b: number; n: number };

const counters: Record<string, Counter> = {};

class Counter extends Component<CounterProps, CounterState> {
    state = { a: 0, b: 0, n: 0 };

    componentDidMount(): void {
        counters[this.props.name] = this;
    }

    componentDidUpdate(_prevProps: CounterProps, prevState: CounterState): void {
        this.props.log?.push(`update ${this.props.name} from ${JSON.stringify(prevState)}`);
    }

    componentWillUnmount(): void {
        this.props.onUnmount?.();
    }

    render() {
        this.props.log?.push(`render ${this.props.name}`);

        return h('p', {}, `a${this.state.a} b${this.state.b} n${this.state.n};`);
    }
}

const increment = (prev: CounterState) => ({ n: prev.n + 1 });

describe('setState batching', () => {
    let container: HTMLElement;
    let other: HTMLElement;

    beforeEach(() => {
        uninstallSyncScheduler();
        container = document.body.appendChild(document.createElement('div'));
        other = document.body.appendChild(document.createElement('div'));
    });

    afterEach(async () => {
        unmountComponentAtNode(container);
        unmountComponentAtNode(other);
        await settle();
        container.remove();
        other.remove();
        installSyncScheduler();
    });

    test('calls of one tick are applied in order, in one render and one commit', async () => {
        const log: string[] = [];
        Anu.render(h(Counter, { name: 'x', log }), container);
        await settle();
        log.length = 0;

        counters.x.setState({ a: 1 });
        counters.x.setState({ b: 1 });
        counters.x.setState(increment);
        counters.x.setState((prev) => ({ n: prev.n + prev.a }));
        counters.x.setState({ a: 2 });
        await settle();

        expect(container.textContent).toBe('a2 b1 n2;');
        expect(log).toEqual(['render x', 'update x from {"a":0,"b":0,"n":0}']);
    });

    test('calls on several components of a root share one commit', async () => {
        const log: string[] = [];
        Anu.render(h('div', {}, h(Counter, { name: 'x', log }), h(Counter, { name: 'y', log })), container);
        await settle();
        log.length = 0;

        const texts: (string | null)[] = [];
        const observer = new MutationObserver(() => texts.push(container.textContent));
        observer.observe(container, { childList: true, characterData: true, subtree: true });

        counters.x.setState(increment);
        counters.y.setState({ a: 1 });
        counters.x.setState(increment);
        await settle();
        observer.disconnect();

        expect(texts).toEqual(['a0 b0 n2;a1 b0 n0;']);
        expect(log.filter((entry) => entry.startsWith('render'))).toEqual(['render x', 'render y']);
    });

    test('a root render and a setState of the same tick are both applied', async () => {
        Anu.render(h('div', {}, h(Counter, { name: 'x' })), container);
        await settle();

        counters.x.setState(increment);
        Anu.render(h('div', {}, h(Counter, { name: 'x' }), 'new'), container);
        counters.x.setState(increment);
        await settle();

        expect(container.textContent).toBe('a0 b0 n2;new');
    });

    test('updates of two roots do not affect each other', async () => {
        Anu.render(h(Counter, { name: 'x' }), container);
        Anu.render(h(Counter, { name: 'y' }), other);
        await settle();

        counters.x.setState(increment);
        counters.y.setState({ a: 5 });
        counters.x.setState(increment);
        counters.y.setState({ b: 6 });
        await settle();

        expect(container.textContent).toBe('a0 b0 n2;');
        expect(other.textContent).toBe('a5 b6 n0;');
    });

    test('an uncaught render error in one root does not hold back the update of another', async () => {
        const Fails = (): never => {
            throw new Error('uncaught');
        };
        const errors: string[] = [];
        const onError = (event: ErrorEvent) => {
            event.preventDefault();
            errors.push(event.error.message);
        };
        Anu.render(h(Counter, { name: 'y' }), other);
        await settle();
        window.addEventListener('error', onError);

        try {
            Anu.render(h(Fails, {}), container);
            counters.y.setState({ a: 1 });
            await settle();
        } finally {
            window.removeEventListener('error', onError);
        }

        expect(errors).toEqual(['uncaught']);
        expect(other.textContent).toBe('a1 b0 n0;');
    });

    test('a long run of functional updates does not overflow the stack', async () => {
        Anu.render(h(Counter, { name: 'x' }), container);
        await settle();

        for (let i = 0; i < 50000; i++) {
            counters.x.setState(increment);
        }

        await settle();

        expect(container.textContent).toBe('a0 b0 n50000;');
    });

    test('a batch retried by an error boundary applies the updates of a surviving component once', async () => {
        let fail: () => void = () => undefined;
        const log: string[] = [];

        class Fuse extends Component<object, { blown: boolean }> {
            state = { blown: false };

            componentDidMount(): void {
                fail = () => this.setState({ blown: true });
            }

            render() {
                if (this.state.blown) {
                    throw new Error('blown');
                }

                return h('i', {}, 'ok');
            }
        }

        class Boundary extends Component<{ children?: any }, { failed: boolean }> {
            state = { failed: false };

            static getDerivedStateFromError() {
                return { failed: true };
            }

            render() {
                return h('div', {}, this.props.children, this.state.failed ? h('b', {}, 'fallback') : h(Fuse, {}));
            }
        }

        Anu.render(h(Boundary, {}, h(Counter, { name: 'x', log })), container);
        await settle();
        log.length = 0;

        counters.x.setState(increment);
        fail();
        await settle();

        expect(container.textContent).toBe('a0 b0 n1;fallback');
        expect(log.filter((entry) => entry.startsWith('update'))).toEqual(['update x from {"a":0,"b":0,"n":0}']);
    });

    test.each(['macro-task', 'sync'])('setState works in every lifecycle with the %s scheduler', async (scheduler) => {
        if (scheduler === 'sync') {
            installSyncScheduler();
        }

        let hide: () => void = () => undefined;

        class Child extends Component<{ onUnmount: () => void }> {
            componentWillUnmount(): void {
                this.props.onUnmount();
            }

            render() {
                return h('i', {}, 'child');
            }
        }

        class Parent extends Component<object, { shown: boolean; mounted: number; updated: number; removed: number }> {
            state = { shown: true, mounted: 0, updated: 0, removed: 0 };

            componentDidMount(): void {
                hide = () => this.setState({ shown: false });
                this.setState({ mounted: 1 });
            }

            componentDidUpdate(): void {
                if (this.state.mounted && !this.state.updated) {
                    this.setState({ updated: 1 });
                }
            }

            render() {
                const { shown, mounted, updated, removed } = this.state;

                return h(
                    'div',
                    {},
                    `m${mounted} u${updated} r${removed} `,
                    shown ? h(Child, { onUnmount: () => this.setState({ removed: 1 }) }) : null
                );
            }
        }

        Anu.render(h(Parent, {}), container);
        await settle();
        expect(container.textContent).toBe('m1 u1 r0 child');

        hide();
        await settle();
        expect(container.textContent).toBe('m1 u1 r1 ');
    });
});
