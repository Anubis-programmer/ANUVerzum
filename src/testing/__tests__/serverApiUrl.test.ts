import Anu from '../../index';
import { installFakeXHR, requests, restoreXHR } from './fakeXHR';

const file = new File(['a'], 'a.txt');

const withParams: [string, (url: string, params?: Record<string, any>) => Promise<unknown>][] = [
    ['get', (url, params) => Anu.ServerAPI.get(url, params)],
    ['delete', (url, params) => Anu.ServerAPI.delete(url, params)]
];

const allMethods: [string, (url: string) => Promise<unknown>][] = [
    ...withParams,
    ['post', url => Anu.ServerAPI.post(url, { a: 1 })],
    ['put', url => Anu.ServerAPI.put(url, { a: 1 })],
    ['file', url => Anu.ServerAPI.file(url, file)]
];

describe('ServerAPI request URL', () => {
    beforeEach(installFakeXHR);

    afterEach(() => {
        restoreXHR();
        Anu.ServerAPI.configure({ baseURL: '' });
    });

    describe.each(allMethods)('%s', (_method, call) => {
        test.each([
            ['/forms/kek kancso', '/forms/kek%20kancso'],
            ['/forms/a  b?q=c d', '/forms/a%20%20b?q=c%20d'],
            ['/forms/kek%20kancso?q=a%26b', '/forms/kek%20kancso?q=a%26b'],
            ['/forms/kek%20kancso 2', '/forms/kek%20kancso%202'],
            ['/forms?x=1#top', '/forms?x=1'],
            ['/forms/my_form', '/forms/my_form']
        ])('%p requests %p', (url, expected) => {
            call(url);

            expect(requests[0].url).toBe(expected);
        });

        test('builds the path the same way with a base URL', () => {
            Anu.ServerAPI.configure({ baseURL: 'https://api.example/my app/' });
            call('/kek kancso');

            expect(requests[0].url).toBe('https://api.example/my%20app/kek%20kancso');
        });
    });

    describe.each(withParams)('%s with params', (_method, call) => {
        test.each([
            ['/forms', '/forms?y=2&z=a%20%26%20b'],
            ['/forms?x=1', '/forms?x=1&y=2&z=a%20%26%20b'],
            ['/forms?', '/forms?y=2&z=a%20%26%20b'],
            ['/forms?x=1&', '/forms?x=1&y=2&z=a%20%26%20b'],
            ['/forms#top', '/forms?y=2&z=a%20%26%20b'],
            ['/forms?x=1#top?a', '/forms?x=1&y=2&z=a%20%26%20b'],
            ['/forms#top?a', '/forms?y=2&z=a%20%26%20b']
        ])('%p requests %p', (url, expected) => {
            call(url, { y: 2, z: 'a & b' });

            expect(requests[0].url).toBe(expected);
        });

        test('empty params leave the URL unchanged', () => {
            call('/forms?x=1', {});

            expect(requests[0].url).toBe('/forms?x=1');
        });

        test('a param that cannot be encoded rejects instead of throwing', async () => {
            await expect(call('/forms', { y: '\uD800' })).rejects.toBeInstanceOf(URIError);
        });
    });
});
