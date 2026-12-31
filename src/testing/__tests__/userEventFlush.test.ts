import Anu from '../../index';
import { unmountComponentAtNode } from '../../core/reconciler';
import { installSyncScheduler, uninstallSyncScheduler } from '../act';

const h = Anu.createElement;

const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
};

const implOf = (wrapper: any): any => {
    const symbol = Object.getOwnPropertySymbols(wrapper).find((key) => String(key) === 'Symbol(impl)');

    return wrapper[symbol as symbol];
};

const userEvent = (target: Element, type: string): void => {
    const event = implOf(new Event(type, { bubbles: true, cancelable: true }));
    event.isTrusted = true;
    implOf(target)._dispatch(event);
};

describe('a waiting update is finished before the next user event', () => {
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

    const show = async (element: any, target = container): Promise<void> => {
        Anu.render(element, target);
        await settle();
    };

    class Form extends Anu.Component<{ onSend: () => void }, { busy: boolean }> {
        state = { busy: false };

        render() {
            return h(
                'button',
                {
                    disabled: this.state.busy,
                    onClick: () => {
                        if (!this.state.busy) {
                            this.props.onSend();
                        }

                        this.setState({ busy: true });
                    }
                },
                'Send'
            );
        }
    }

    test.each([
        'pointerdown',
        'pointerup',
        'mousedown',
        'mouseup',
        'touchstart',
        'touchend',
        'click',
        'dblclick',
        'keydown',
        'keyup',
        'beforeinput',
        'submit',
        'paste',
        'cut',
        'compositionstart'
    ])('%s finds the updated screen', async (type) => {
        const onSend = jest.fn();
        await show(h(Form, { onSend }));
        const button = container.querySelector('button') as HTMLButtonElement;

        userEvent(button, 'click');
        expect(button.disabled).toBe(false);

        let disabledAtEvent: boolean | null = null;
        container.addEventListener(
            type,
            () => {
                disabledAtEvent = button.disabled;
            },
            { capture: true, once: true }
        );
        userEvent(button, type);

        expect(disabledAtEvent).toBe(true);
        expect(onSend).toHaveBeenCalledTimes(1);
    });

    test.each(['input', 'change', 'compositionend'])(
        '%s keeps the value that the user has just entered',
        async (type) => {
            const seen: string[] = [];

            class Field extends Anu.Component<object, { value: string }> {
                state = { value: '' };

                render() {
                    const read = (event: any) => {
                        seen.push(event.target.value);
                        this.setState({ value: event.target.value });
                    };

                    return h('input', {
                        value: this.state.value,
                        onInput: read,
                        onChange: read,
                        onCompositionEnd: read
                    });
                }
            }

            await show(h(Field, {}));
            const input = container.querySelector('input') as HTMLInputElement;

            ['1', '2'].forEach((value) => {
                input.value = value;
                userEvent(input, type);
            });
            await settle();

            expect(seen).toEqual(['1', '2']);
            expect(input.value).toBe('2');
        }
    );

    test('a click handled by a child and its parent causes one render', async () => {
        let renders = 0;

        class Counter extends Anu.Component<object, { n: number }> {
            state = { n: 0 };

            render() {
                renders++;
                const add = () => this.setState(({ n }) => ({ n: n + 1 }));

                return h('div', { onClick: add }, h('button', { onClick: add }, `${this.state.n}`));
            }
        }

        await show(h(Counter, {}));
        renders = 0;

        userEvent(container.querySelector('button') as Element, 'click');
        await settle();

        expect(container.textContent).toBe('2');
        expect(renders).toBe(1);
    });

    test('an event dispatched by a script does not render', async () => {
        await show(h(Form, { onSend: () => {} }));
        const button = container.querySelector('button') as HTMLButtonElement;

        button.click();
        button.dispatchEvent(new Event('keydown', { bubbles: true }));

        expect(button.disabled).toBe(false);
    });

    test('an event fired during a render or a commit does not start another render inside it', async () => {
        const log: string[] = [];
        const instances: Record<string, any> = {};

        class Inner extends Anu.Component<{ n: number }> {
            componentDidUpdate() {
                log.push(`did inner ${this.props.n}`);

                if (this.props.n === 1) {
                    instances.current.setState({ n: 2 });
                    userEvent(container, 'click');
                    log.push('after the event in the commit');
                }
            }

            render() {
                log.push(`render inner ${this.props.n}`);

                if (this.props.n === 1) {
                    userEvent(container, 'click');
                }

                return h('p', {}, `${this.props.n}`);
            }
        }

        class Outer extends Anu.Component<object, { n: number }> {
            state = { n: 0 };

            componentDidMount() {
                instances.current = this;
            }

            componentDidUpdate() {
                log.push(`did outer ${this.state.n}`);
            }

            render() {
                return h(Inner, { n: this.state.n });
            }
        }

        await show(h(Outer, {}));
        log.length = 0;

        instances.current.setState({ n: 1 });
        await settle();

        expect(container.textContent).toBe('2');
        expect(log).toEqual([
            'render inner 1',
            'did inner 1',
            'after the event in the commit',
            'did outer 1',
            'render inner 2',
            'did inner 2',
            'did outer 2'
        ]);
    });

    test('the updates of every container are finished', () => {
        Anu.render(h('p', {}, 'one'), container);
        Anu.render(h('p', {}, 'two'), other);

        userEvent(document.body, 'keydown');

        expect(container.textContent).toBe('one');
        expect(other.textContent).toBe('two');
    });

    test('a component that updates itself endlessly does not block the event', async () => {
        let stopped = false;

        class Endless extends Anu.Component<object, { n: number }> {
            state = { n: 0 };

            componentDidMount() {
                this.setState({ n: 1 });
            }

            componentDidUpdate() {
                if (!stopped) {
                    this.setState(({ n }) => ({ n: n + 1 }));
                }
            }

            render() {
                return h('p', {}, `${this.state.n}`);
            }
        }

        Anu.render(h(Endless, {}), container);
        const onKeyDown = jest.fn();
        document.body.addEventListener('keydown', onKeyDown, { once: true });

        userEvent(document.body, 'keydown');
        stopped = true;

        expect(onKeyDown).toHaveBeenCalledTimes(1);
        await settle();
    });

    test('after a render error the next event finishes the updates again', async () => {
        const instances: Record<string, any> = {};

        class Fragile extends Anu.Component<object, { text: string }> {
            state = { text: 'ok' };

            componentDidMount() {
                instances.current = this;
            }

            render() {
                if (this.state.text === 'bad') {
                    throw new Error('bad');
                }

                return h('p', {}, this.state.text);
            }
        }

        await show(h(Fragile, {}));
        const onError = jest.fn((event: ErrorEvent) => event.preventDefault());
        window.addEventListener('error', onError);

        instances.current.setState({ text: 'bad' });
        userEvent(container, 'click');
        instances.current.setState({ text: 'fixed' });
        userEvent(container, 'click');
        window.removeEventListener('error', onError);

        expect(onError).toHaveBeenCalledTimes(1);
        expect(container.textContent).toBe('fixed');
    });
});
