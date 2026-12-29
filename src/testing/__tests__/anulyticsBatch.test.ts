import Anu from '../../index';
import { render } from '../index';

const { Anulytics, createElement: h } = Anu;

describe('Anulytics batches', () => {
    let postSpy: jest.SpyInstance;
    let visibility: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(1000);
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        window.matchMedia = jest.fn(() => ({ matches: false })) as any;
    });

    afterEach(() => {
        postSpy.mockRestore();
        visibility.mockRestore();
        jest.useRealTimers();
    });

    const provider = (props: Record<string, any> = {}) =>
        h(Anulytics.Provider, {
            enabled: true,
            analyticsUrl: '/analytics',
            onSuccess: () => {},
            onFail: () => {},
            ...props
        });

    const track = (type: string, props?: unknown) => Anulytics.trackEvent({ type }, props);

    const names = (): string[][] =>
        postSpy.mock.calls.map(([, batch]) =>
            batch.map((body: any) => (body.userAction ? body.userAction.eventType : Object.keys(body)[2]))
        );

    const hide = () => {
        visibility.mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
    };

    test('are sent when the size limit is reached, in order', () => {
        render(provider({ batchSize: 3 }));
        track('a');
        expect(postSpy).not.toHaveBeenCalled();

        track('b');
        track('c');
        expect(names()).toEqual([['initialization', 'a', 'b']]);
        expect(postSpy.mock.calls[0][2]).toEqual({ keepalive: true });
    });

    test('are sent when the time limit is reached, counted from the first waiting event', () => {
        render(provider({ batchInterval: 1000 }));
        jest.advanceTimersByTime(900);
        track('a');
        expect(postSpy).not.toHaveBeenCalled();

        jest.advanceTimersByTime(100);
        expect(names()).toEqual([['initialization', 'a']]);
        expect(postSpy.mock.calls[0][2]).toEqual({ keepalive: true });

        jest.advanceTimersByTime(10000);
        expect(postSpy).toHaveBeenCalledTimes(1);
    });

    test('use 10 events and 5 seconds by default', () => {
        render(provider());
        'abcdefghi'.split('').forEach(type => track(type));
        expect(names()).toEqual([['initialization', ...'abcdefghi'.split('')]]);

        track('j');
        jest.advanceTimersByTime(4999);
        expect(postSpy).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(names()[1]).toEqual(['j']);
    });

    test('keep the original time of the events', () => {
        render(provider());
        jest.advanceTimersByTime(500);
        track('a');
        jest.advanceTimersByTime(4500);

        const [[, [first, second]]] = postSpy.mock.calls;
        expect(first.initialization.timestamp).toBe(1000);
        expect(second.userAction.timestamp).toBe(1500);
    });

    test('keep the values the events had when they happened', () => {
        const props = { step: 1 };
        const { rerender } = render(provider({ userData: { id: 1 } }));
        track('a', props);
        props.step = 2;
        rerender(provider({ userData: { id: 2 } }));
        track('b', props);
        jest.advanceTimersByTime(5000);

        const [[, batch]] = postSpy.mock.calls;
        expect(batch.map((body: any) => body.user.id)).toEqual([1, 1, 2]);
        expect(batch.slice(1).map((body: any) => body.userAction.properties.props.step)).toEqual([1, 2]);
    });

    test('are sent once with keepalive when the page is hidden, page leave last', () => {
        render(provider({ batchSize: 3 }));
        track('a');
        hide();

        expect(names()).toEqual([['initialization', 'a', 'pageLeave']]);
        expect(postSpy.mock.calls[0][2]).toEqual({ keepalive: true });
    });

    test.each([
        ['https://other.example/path?token=secret#part', 'https://other.example/path'],
        ['https://other.example/path#part?x=1', 'https://other.example/path'],
        ['https://other.example/', 'https://other.example/'],
        ['', null]
    ])('contain the referrer "%s" as %s', (referrer, sent) => {
        const referrerSpy = jest.spyOn(document, 'referrer', 'get').mockReturnValue(referrer);
        render(provider({ events: ['pageLeave'] }));
        hide();
        referrerSpy.mockRestore();

        expect(postSpy.mock.calls[0][1][0].system.referrer).toBe(sent);
    });

    test('are sent on hiding even if pageLeave is not tracked', () => {
        render(provider({ events: ['userAction'] }));
        track('a');
        hide();

        expect(names()).toEqual([['a']]);
    });

    test('do not wait while the page is hidden', () => {
        render(provider());
        hide();
        track('late');

        expect(names()[1]).toEqual(['late']);
        expect(postSpy.mock.calls[1][2]).toEqual({ keepalive: true });
    });

    test('are dropped when tracking is disabled, also after switching it on again', () => {
        const { rerender } = render(provider());
        track('a');
        rerender(provider({ enabled: false }));
        hide();
        visibility.mockReturnValue('visible');
        jest.advanceTimersByTime(10000);
        expect(postSpy).not.toHaveBeenCalled();

        rerender(provider());
        jest.advanceTimersByTime(5000);
        expect(names()).toEqual([['initialization']]);
    });

    test('leave out waiting events whose type was removed from events', () => {
        const { rerender } = render(provider());
        track('a');
        rerender(provider({ events: ['initialization'] }));
        jest.advanceTimersByTime(5000);

        expect(names()).toEqual([['initialization']]);
    });

    test('are sent when the provider unmounts while enabled', () => {
        const { unmount } = render(provider());
        track('a');
        unmount();

        expect(names()).toEqual([['initialization', 'a']]);
    });

    test('drop an event that cannot be serialized, without an error in the application or losing the others', () => {
        const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const circular: Record<string, any> = {};
        circular.self = circular;
        render(provider());

        expect(() => track('bad', circular)).not.toThrow();
        track('good');
        jest.advanceTimersByTime(5000);

        expect(names()).toEqual([['initialization', 'good']]);
        expect(consoleSpy).toHaveBeenCalledTimes(1);
        consoleSpy.mockRestore();
    });
});
