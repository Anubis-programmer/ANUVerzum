import Anu, { Component } from '../../index';
import { render, fireEvent } from '../index';

let calls: Array<{ prevProps: any; prevState: any }>;

class Bumper extends Component<object, { n: number }> {
    state = { n: 0 };

    render(): any {
        return Anu.createElement('button', { onClick: () => this.setState({ n: this.state.n + 1 }) }, 'bump');
    }
}

class Parent extends Component<{ label: string }, { open: boolean }> {
    state = { open: true };

    componentDidUpdate(prevProps: { label: string }, prevState: { open: boolean }): void {
        calls.push({ prevProps, prevState });
    }

    render(): any {
        return Anu.createElement(
            'div',
            null,
            Anu.createElement('button', { onClick: () => this.setState({ open: false }) }, 'close'),
            Anu.createElement(Bumper, null)
        );
    }
}

describe('componentDidUpdate receives defined prevProps/prevState', () => {
    beforeEach(() => {
        calls = [];
    });

    test('an ancestor skipped during the setState of a descendant gets no call', () => {
        const { getByText } = render(Anu.createElement(Parent, { label: 'x' }));

        expect(() => fireEvent.click(getByText('bump'))).not.toThrow();
        expect(calls).toEqual([]);
    });

    test('after its own setState, prevState is the state before it and prevProps are the unchanged props', () => {
        const { getByText } = render(Anu.createElement(Parent, { label: 'x' }));
        fireEvent.click(getByText('bump'));
        fireEvent.click(getByText('close'));

        expect(calls).toEqual([{ prevProps: { label: 'x' }, prevState: { open: true } }]);
    });

    test('after new props, prevProps are the props before them and prevState is the unchanged state', () => {
        const { getByText, rerender } = render(Anu.createElement(Parent, { label: 'x' }));
        fireEvent.click(getByText('bump'));
        rerender(Anu.createElement(Parent, { label: 'y' }));

        expect(calls).toEqual([{ prevProps: { label: 'x' }, prevState: { open: true } }]);
    });
});
