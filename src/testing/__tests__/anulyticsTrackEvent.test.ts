import Anu from '../../index';
import { render } from '../index';

describe('Anulytics.trackEvent', () => {
    let postSpy: jest.SpyInstance;

    beforeEach(() => {
        postSpy = jest.spyOn(Anu.ServerAPI, 'post').mockResolvedValue({ status: 200, response: {} });
        window.history.replaceState(null, '', '/form');
    });

    afterEach(() => postSpy.mockRestore());

    const typeInto = (props?: unknown) => {
        const { container } = render(
            Anu.createElement(
                Anu.Anulytics.Provider,
                { enabled: true, batchSize: 1, analyticsUrl: '/analytics', onSuccess: () => {}, onFail: () => {} },
                Anu.createElement('input', {
                    id: 'email',
                    name: 'mail',
                    onKeyUp: (event: any) => Anu.Anulytics.trackEvent(event, props)
                })
            )
        );
        const input = container.querySelector('input') as HTMLInputElement;
        input.value = 'typed';
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA', keyCode: 65, bubbles: true }));

        return postSpy.mock.calls[postSpy.mock.calls.length - 1][1][0].userAction;
    };

    test('sends neither the typed value nor the key code', () => {
        const event = typeInto();

        expect(event).toEqual({
            eventType: 'keyup',
            timestamp: expect.any(Number),
            properties: {
                id: 'email',
                name: 'mail',
                nodeName: 'INPUT',
                pageX: 0,
                pageY: 0,
                scrollTop: 0,
                scrollLeft: 0,
                url: '/form',
                props: null
            }
        });
        expect(JSON.stringify(event)).not.toMatch(/typed|KeyA|keyCode|value/);
    });

    test('sends the content of props unchanged, even a value or a key code', () => {
        const props = { value: 'typed', keyCode: 65, nested: { list: [1, null, ''] } };

        expect(typeInto(props).properties.props).toEqual(props);
    });
});
