import { Component } from './Component';
import { Props } from '../elements';
import { isNotNullish } from '../../misc/utils';

export interface HeadProps extends Props {
    title?: string;
    description?: string;
}

type HeadField = 'title' | 'description';

type HeadFieldAccess = {
    read: () => string | null;
    write: (value: string | null) => void;
};

const createMetaAccess = (name: string): HeadFieldAccess => {
    const find = (): HTMLMetaElement | null => document.head.querySelector<HTMLMetaElement>(`meta[name="${name}" i]`);

    return {
        read: () => find()?.getAttribute('content') ?? null,
        write: value => {
            const existing = find();

            if (!isNotNullish(value)) {
                existing?.remove();

                return;
            }

            const tag = existing ?? document.createElement('meta');
            tag.setAttribute('content', value);

            if (!existing) {
                tag.setAttribute('name', name);
                document.head.appendChild(tag);
            }
        }
    };
};

const fields: Record<HeadField, HeadFieldAccess> = {
    title: {
        read: () => document.title,
        write: value => {
            document.title = value ?? '';
        }
    },
    description: createMetaAccess('description')
};

const mounted: Head[] = [];
const originals = new Map<HeadField, string | null>();

const applyField = (field: HeadField): void => {
    const { read, write } = fields[field];
    const values = mounted.map(({ props }) => props[field]).filter(isNotNullish);

    if (values.length > 0) {
        if (!originals.has(field)) {
            originals.set(field, read());
        }

        write(values[values.length - 1]);
    } else if (originals.has(field)) {
        write(originals.get(field) ?? null);
        originals.delete(field);
    }
};

const applyHead = (): void => {
    applyField('title');
    applyField('description');
};

export class Head extends Component<HeadProps> {
    componentDidMount(): void {
        mounted.push(this);
        applyHead();
    }

    componentDidUpdate(): void {
        applyHead();
    }

    componentWillUnmount(): void {
        const index = mounted.indexOf(this);

        if (index > -1) {
            mounted.splice(index, 1);
            applyHead();
        }
    }

    render(): null {
        return null;
    }
}

export default Head;
