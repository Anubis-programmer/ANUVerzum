import Anu, { Component } from '../../index';
import { render, act } from '../index';
import { installSyncScheduler, uninstallSyncScheduler } from '../act';

const flushMacroTasks = async (predicate: () => boolean, tries = 20): Promise<void> => {
    for (let i = 0; i < tries; i++) {
        if (predicate()) {
            return;
        }

        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
};

describe('scheduler', () => {
    test('production scheduler commits via an async macro-task, not requestIdleCallback', async () => {
        uninstallSyncScheduler();

        try {
            const container = document.createElement('div');
            document.body.appendChild(container);

            Anu.render(Anu.createElement('p', {}, 'committed'), container);

            expect(container.textContent).toBe('');

            await flushMacroTasks(() => container.textContent === 'committed');
            expect(container.textContent).toBe('committed');

            container.remove();
        } finally {
            installSyncScheduler();
        }
    });

    test('no other code runs between the render and the commit of an update', async () => {
        uninstallSyncScheduler();

        const container = document.createElement('div');
        const seen: { screen: string | null; props: string }[] = [];
        let rename: (name: string) => void = () => undefined;

        const Slow = () => {
            const end = performance.now() + 10;
            let now = performance.now();

            while (now < end) {
                now = performance.now();
            }

            return Anu.createElement('i', {}, 'x');
        };

        class Item extends Component<{ name: string }> {
            render() {
                queueMicrotask(() => {
                    seen.push({ screen: container.querySelector('b')!.textContent, props: this.props.name });
                });

                return Anu.createElement('b', {}, this.props.name);
            }
        }

        class App extends Component<object, { name: string }> {
            state = { name: 'A' };

            componentDidMount() {
                rename = (name) => this.setState({ name });
            }

            render() {
                return Anu.createElement(
                    'div',
                    {},
                    Anu.createElement(Item, { name: this.state.name }),
                    Anu.createElement(Slow, {}),
                    Anu.createElement(Slow, {})
                );
            }
        }

        try {
            document.body.appendChild(container);
            Anu.render(Anu.createElement('b', {}, 'first'), container);
            await flushMacroTasks(() => container.textContent === 'first');
            Anu.render(Anu.createElement(App, {}), container);
            await flushMacroTasks(() => container.textContent === 'Axx');
            seen.length = 0;

            rename('B');
            expect(container.textContent).toBe('Axx');

            await flushMacroTasks(() => container.textContent === 'Bxx');
            expect(container.textContent).toBe('Bxx');
            expect(seen).toEqual([{ screen: 'B', props: 'B' }]);
        } finally {
            container.remove();
            installSyncScheduler();
        }
    });

    test('many setState updates in a single tick all commit to the final state', () => {
        let instance: Rapid | null = null;

        class Rapid extends Component<{}, { n: number }> {
            state = { n: 0 };

            constructor(props: {}) {
                super(props);
                instance = this;
            }

            render() {
                return Anu.createElement('p', {}, `n: ${this.state.n}`);
            }
        }

        const { getByText } = render(Anu.createElement(Rapid, {}));

        act(() => {
            for (let i = 1; i <= 25; i++) {
                instance!.setState({ n: i });
            }
        });

        expect(getByText('n: 25')).toBeDefined();
    });
});
