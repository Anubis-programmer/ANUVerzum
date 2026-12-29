import Anu from '../../index';
import { render } from '../index';

type State = { password: string };

const reducer = (state: State = { password: 'secret' }, action: Record<string, any>): State =>
    action.type === 'login' ? { password: 'changed-secret' } : state;

const provider = (trackedActions?: Record<string, string[]>) =>
    Anu.createElement(Anu.Anulytics.Provider, {
        enabled: true,
        batchSize: 1,
        analyticsUrl: '/analytics',
        onSuccess: () => {},
        onFail: () => {},
        trackedActions
    });

describe('Anulytics state change events', () => {
    let postSpy: jest.SpyInstance;

    beforeEach(() => {
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        window.history.replaceState(null, '', '/cart');
    });

    afterEach(() => postSpy.mockRestore());

    const dispatch = (action: { type: string; [key: string]: any }) => {
        Anu.store.createStore<State>(reducer, { password: 'secret' }).dispatch(action);

        return postSpy.mock.calls[postSpy.mock.calls.length - 1][1][0].stateChange;
    };

    test('send only the type, time and path by default', () => {
        render(provider());

        expect(dispatch({ type: 'login', p: { name: 'N' } })).toEqual({
            eventType: 'login',
            timestamp: expect.any(Number),
            properties: { url: '/cart' }
        });
    });

    test('never contain the previous or next state', () => {
        render(provider({ login: ['p.name', 'prevState', 'nextState', 'password'] }));
        dispatch({ type: 'login', p: { name: 'N' } });

        const sent = JSON.stringify(postSpy.mock.calls);
        expect(sent).toContain('"p.name":"N"');
        expect(sent).not.toMatch(/secret|prevState|nextState|password/);
    });

    test('contain only the listed fields, nested ones too', () => {
        render(provider({ 'form/select': ['formId', 'payload.patternId', 'items.0.id'] }));
        const { properties } = dispatch({
            type: 'form/select',
            formId: 7,
            payload: { patternId: 'tulip', name: 'N' },
            items: [{ id: 1, address: 'A' }],
            email: 'e'
        });

        expect(properties).toEqual({
            url: '/cart',
            action: { formId: 7, 'payload.patternId': 'tulip', 'items.0.id': 1 }
        });
    });

    test('keep listed falsy values', () => {
        render(provider({ a: ['zero', 'no', 'empty', 'nothing'] }));

        expect(dispatch({ type: 'a', zero: 0, no: false, empty: '', nothing: null }).properties.action).toEqual({
            zero: 0,
            no: false,
            empty: '',
            nothing: null
        });
    });

    test('leave out missing fields without an error', () => {
        render(provider({ a: ['id', 'missing', 'payload.x.y', 'nothing.x', 'id.length', 'toString', 'undef'] }));

        expect(dispatch({ type: 'a', id: 'abc', nothing: null, undef: undefined }).properties).toEqual({
            url: '/cart',
            action: { id: 'abc' }
        });
    });

    test('have no action key when nothing was found or another type is listed', () => {
        render(provider({ a: ['missing'], b: ['id'] }));

        expect(dispatch({ type: 'a', id: 1 }).properties).toEqual({ url: '/cart' });
        expect(dispatch({ type: 'c', id: 1 }).properties).toEqual({ url: '/cart' });
    });

    test.each(['constructor', 'toString', '__proto__'])('treat the action type %p as not listed', type => {
        render(provider({ a: ['id'] }));

        expect(dispatch({ type, id: 1, name: 'N' }).properties).toEqual({ url: '/cart' });
    });

    test('follow a changed trackedActions prop', () => {
        const { rerender } = render(provider({ a: ['id'] }));
        rerender(provider());

        expect(dispatch({ type: 'a', id: 1 }).properties).toEqual({ url: '/cart' });
    });
});
