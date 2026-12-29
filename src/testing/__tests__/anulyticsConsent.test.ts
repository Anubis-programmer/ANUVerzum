import Anu, { Component } from '../../index';
import type { AnulyticsEventType, AnuNode } from '../../index';
import { act, render } from '../index';

const { createElement: h, Anulytics, History } = Anu;

type Options = {
    enabled?: boolean;
    events?: AnulyticsEventType[];
    userData?: Record<string, any>;
};

describe('Anulytics consent', () => {
    let postSpy: jest.SpyInstance;
    let visibility: jest.SpyInstance;

    beforeEach(() => {
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        window.matchMedia = jest.fn(() => ({ matches: false })) as any;
        window.history.replaceState(null, '', '/');
    });

    afterEach(() => {
        postSpy.mockRestore();
        visibility.mockRestore();
    });

    const app = (options: Options = {}, ...children: any[]) =>
        h(
            Anulytics.Provider,
            { batchSize: 1, analyticsUrl: '/analytics', onSuccess: () => {}, onFail: () => {}, ...options },
            ...children
        );

    const store = Anu.store.createStore((state = {}) => state, {});

    const fireAll = () => {
        store.dispatch({ type: 'a' });
        Anulytics.trackEvent({ type: 'click' });
        act(() => History.goTo('/next'));
        visibility.mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        visibility.mockReturnValue('visible');
    };

    const sentTypes = () =>
        postSpy.mock.calls.map(([, [body]]) =>
            Object.keys(body).find(key => ['startDate', 'user', 'system'].indexOf(key) === -1)
        );

    test.each([undefined, false, 'denied', 1, null])('sends nothing when enabled is %p', enabled => {
        render(app({ enabled: enabled as boolean }));
        fireAll();

        expect(postSpy).not.toHaveBeenCalled();
    });

    test('sends every type when enabled', () => {
        render(app({ enabled: true }));
        fireAll();

        expect(sentTypes()).toEqual(['initialization', 'stateChange', 'userAction', 'navigation', 'pageLeave']);
    });

    test('switching on sends one initialization event and nothing from before', () => {
        const { rerender } = render(app({ enabled: false }));
        fireAll();
        rerender(app({ enabled: true }));
        rerender(app({ enabled: true }));

        expect(sentTypes()).toEqual(['initialization']);
        expect(postSpy.mock.calls[0][1][0].initialization.eventType).toBe('/next');
    });

    test('the session starts when tracking is switched on, not before', () => {
        const now = jest.spyOn(Date.prototype, 'getTime').mockReturnValue(1000);
        const { rerender } = render(app());
        now.mockReturnValue(2000);
        rerender(app({ enabled: true }));
        now.mockReturnValue(3000);
        store.dispatch({ type: 'a' });
        now.mockRestore();

        const [first, second] = postSpy.mock.calls.map(([, [body]]) => body);
        expect(first.startDate).toBe(2000);
        expect(first.initialization.timestamp).toBe(2000);
        expect(second.startDate).toBe(2000);
        expect(second.stateChange.timestamp).toBe(3000);
    });

    test('switching off stops every event, switching on again starts a new session', () => {
        const { rerender } = render(app({ enabled: true }));
        rerender(app({ enabled: false }));
        postSpy.mockClear();
        fireAll();
        expect(postSpy).not.toHaveBeenCalled();

        rerender(app({ enabled: true }));
        expect(sentTypes()).toEqual(['initialization']);
    });

    test('an action dispatched by a child during the switch is not sent before or after consent', () => {
        class Dispatcher extends Component<{ step: number }> {
            componentDidUpdate(): void {
                store.dispatch({ type: `step ${this.props.step}` });
            }

            render(): AnuNode {
                return null;
            }
        }

        const { rerender } = render(app({ enabled: false }, h(Dispatcher, { step: 1 })));
        rerender(app({ enabled: true }, h(Dispatcher, { step: 2 })));
        expect(sentTypes()).toEqual(['initialization']);

        rerender(app({ enabled: false }, h(Dispatcher, { step: 3 })));
        expect(sentTypes()).toEqual(['initialization']);
    });

    test('switching does not remount the children', () => {
        const didMount = jest.fn();
        const willUnmount = jest.fn();

        class Child extends Component {
            componentDidMount(): void {
                didMount();
            }

            componentWillUnmount(): void {
                willUnmount();
            }

            render(): AnuNode {
                return h('input', { 'data-testid': 'field' });
            }
        }

        const { rerender, getByTestId } = render(app({ enabled: false }, h(Child, {})));
        const field = getByTestId('field');
        rerender(app({ enabled: true }, h(Child, {})));
        rerender(app({ enabled: false }, h(Child, {})));

        expect(getByTestId('field')).toBe(field);
        expect(didMount).toHaveBeenCalledTimes(1);
        expect(willUnmount).not.toHaveBeenCalled();
    });

    test('sends only the types listed in events, and follows a changed list', () => {
        const { rerender } = render(app({ enabled: true, events: ['navigation', 'userAction'] }));
        fireAll();
        expect(sentTypes()).toEqual(['userAction', 'navigation']);

        postSpy.mockClear();
        rerender(app({ enabled: true, events: [] }));
        fireAll();
        expect(postSpy).not.toHaveBeenCalled();
    });

    test('userData follows a login and a logout', () => {
        const users = () => postSpy.mock.calls.map(([, [body]]) => body.user);
        const { rerender } = render(app({ enabled: true }));
        rerender(app({ enabled: true, userData: { id: 7 } }));
        store.dispatch({ type: 'a' });
        rerender(app({ enabled: true }));
        store.dispatch({ type: 'a' });

        expect(users()).toEqual([{}, { id: 7 }, {}]);
    });

    test('unmounting stops tracking', () => {
        const { unmount } = render(app({ enabled: true }));
        unmount();
        postSpy.mockClear();
        fireAll();

        expect(postSpy).not.toHaveBeenCalled();
    });
});
