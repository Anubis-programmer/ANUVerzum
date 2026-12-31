import { Component } from './Component';
import { AnuNode } from '../elements';

export class Fragment extends Component {
    render(): AnuNode {
        return this.props.children;
    }
}
