import Anu, { Component } from '../../index';
import { unmountComponentAtNode } from '../../core/reconciler';
import { installSyncScheduler, uninstallSyncScheduler } from '../act';

const h = Anu.createElement;

const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
};

type CounterState = { n: number };

const live = {} as { counter: Counter; fuse: Fuse; app: Component<any, any> };
let updates: string[];

class Counter extends Component<object, CounterState> {
    state = { n: 0 };

    componentDidMount(): void {
        live.counter = this;
    }

    componentDidUpdate(_prevProps: object, prevState: CounterState): void {
        updates.push(`${prevState.n} -> ${this.state.n}`);
    }

    render() {
        return h('span', {}, `n${this.state.n}`);
    }
}

class Fuse extends Component<object, { bad: boolean }> {
    state = { bad: false };

    componentDidMount(): void {
        live.fuse = this;
    }

    render() {
        if (this.state.bad) {
            throw new Error('bad');
        }

        return h('b', {}, 'ok');
    }
}

const increment = (prev: CounterState) => ({ n: prev.n + 1 });

describe('a render error without an error boundary', () => {
    let container: HTMLElement;
    let errors: string[];

    const onError = (event: ErrorEvent): void => {
        event.preventDefault();
        errors.push(event.error.message);
    };

    beforeEach(() => {
        uninstallSyncScheduler();
        errors = [];
        updates = [];
        container = document.body.appendChild(document.createElement('div'));
        window.addEventListener('error', onError);
    });

    afterEach(async () => {
        unmountComponentAtNode(container);
        await settle();
        window.removeEventListener('error', onError);
        container.remove();
        installSyncScheduler();
    });

    test('keeps the last good screen and state, and applies the pending updates once after the cause is corrected', async () => {
        Anu.render(h('div', {}, h(Counter, {}), h(Fuse, {})), container);
        await settle();
        const nodes = Array.from(container.querySelectorAll('span, b'));

        live.counter.setState(increment);
        live.fuse.setState({ bad: true });
        await settle();

        expect(errors).toEqual(['bad']);
        expect(container.textContent).toBe('n0ok');
        expect(live.counter.state.n).toBe(0);
        expect(live.fuse.state.bad).toBe(false);

        live.fuse.setState({ bad: false });
        await settle();

        expect(container.textContent).toBe('n1ok');
        expect(live.counter.state.n).toBe(1);

        live.counter.setState(increment);
        await settle();

        expect(container.textContent).toBe('n2ok');
        expect(Array.from(container.querySelectorAll('span, b'))).toEqual(nodes);
        expect(updates).toEqual(['0 -> 1', '1 -> 2']);
        expect(errors).toEqual(['bad']);
    });

    test('throws again on every update of the root until the cause is corrected', async () => {
        Anu.render(h('div', {}, h(Counter, {}), h(Fuse, {})), container);
        await settle();

        live.fuse.setState({ bad: true });
        await settle();
        live.counter.setState(increment);
        await settle();

        expect(errors).toEqual(['bad', 'bad']);
        expect(container.textContent).toBe('n0ok');

        live.fuse.setState({ bad: false });
        await settle();

        expect(errors).toEqual(['bad', 'bad']);
        expect(container.textContent).toBe('n1ok');
    });

    test('restores the props of function and class components', async () => {
        const Label = ({ text }: { text: string }) => h('i', {}, text);

        class Title extends Component<{ text: string }> {
            render() {
                return h('b', {}, this.props.text);
            }
        }

        const Fails = (): never => {
            throw new Error('bad');
        };
        const label = (text: string) => h(Label, { text });
        const title = (text: string) => h(Title, { text });
        const newLabel = label('new');
        const newTitle = title('new');

        Anu.render(h('div', {}, label('old'), title('old')), container);
        await settle();

        Anu.render(h('div', {}, newLabel, newTitle, h(Fails, {})), container);
        await settle();

        expect(errors).toEqual(['bad']);
        expect(container.textContent).toBe('oldold');

        Anu.render(h('div', {}, newLabel, newTitle), container);
        await settle();

        expect(container.textContent).toBe('newnew');
    });

    test('ignores the setState of a component that was created by the failed render', async () => {
        const { Provider, Consumer } = Anu.createContext<{ value: string }>({ value: '' });

        class App extends Component<object, { value: string; extra: boolean; bad: boolean }> {
            state = { value: 'a', extra: false, bad: false };

            componentDidMount(): void {
                live.app = this;
            }

            render() {
                const { value, extra, bad } = this.state;
                const show = (ctx: any) => h('i', {}, ctx.value.value);

                return h(
                    'div',
                    {},
                    h(
                        Provider as any,
                        { value },
                        h(Consumer as any, {}, show),
                        extra && h(Consumer as any, {}, show),
                        h(() => {
                            if (bad) {
                                throw new Error('bad');
                            }

                            return h('b', {}, 'ok');
                        }, {})
                    )
                );
            }
        }

        Anu.render(h(App, {}), container);
        await settle();

        live.app.setState({ extra: true, bad: true });
        await settle();
        live.app.setState({ extra: false, bad: false });
        await settle();

        expect(container.textContent).toBe('aok');

        live.app.setState({ value: 'b' });
        await settle();

        expect(container.textContent).toBe('bok');
        expect(errors).toEqual(['bad']);
    });

    test('ignores the late setState of a component whose first render failed', async () => {
        let makeReady: () => void = () => undefined;

        class Late extends Component<object, { ready: boolean }> {
            state = { ready: false };

            render() {
                makeReady = () => this.setState({ ready: true });

                return h('i', {}, 'late');
            }
        }

        const Fails = (): never => {
            throw new Error('bad');
        };

        Anu.render(h('div', {}, h(Counter, {})), container);
        await settle();
        Anu.render(h('div', {}, h(Counter, {}), h(Late, {}), h(Fails, {})), container);
        await settle();

        makeReady();
        await settle();
        live.counter.setState(increment);
        await settle();

        expect(errors).toEqual(['bad']);
        expect(container.innerHTML).toBe('<div><span>n1</span></div>');

        Anu.render(h('div', {}, h(Counter, {}), h(Late, {})), container);
        await settle();

        expect(container.innerHTML).toBe('<div><span>n1</span><i>late</i></div>');
    });
});
