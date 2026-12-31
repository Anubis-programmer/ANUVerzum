/** @jest-environment node */

test('the reconciler can be imported without a window', async () => {
    expect(typeof window).toBe('undefined');

    const { render } = await import('../../core/reconciler');

    expect(typeof render).toBe('function');
});
