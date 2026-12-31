import { isNotNullish } from '../misc/utils';

export const TEXT_ELEMENT = 'TEXT_ELEMENT' as const;

export type AnuChild = AnuElement | string | number | boolean | null | undefined;

export type AnuNode = AnuChild | AnuNode[];

export type AnuCSSProperties = Partial<Record<keyof CSSStyleDeclaration, string | number>> & {
    [customProperty: `--${string}`]: string | number;
};

export type Props = {
    children?: AnuNode;
    style?: AnuCSSProperties;
    [key: string]: any;
};

export type Ref<T> = { current: T | null };

export type FunctionComponent<P extends Props = Props> = (props: P) => AnuElement<any, any> | AnuElement<any, any>[] | string | number | boolean | null | undefined;

export type ComponentConstructor<P extends Props = Props> = new (props: P, context?: Record<string, any>) => any;

export const PORTAL_ELEMENT = Symbol('portal');
export type PortalElementType = typeof PORTAL_ELEMENT;
export type ElementType = string | FunctionComponent<any> | ComponentConstructor<any> | PortalElementType;

export type AnuElement<P = Props, T extends ElementType = ElementType> = {
    type: T;
    props: P;
    key: string | null;
    ref: Ref<any> | null;
};

const createTextElement = (value: string | number | boolean): AnuElement => ({
    type: TEXT_ELEMENT,
    props: { nodeValue: String(value) },
    key: null,
    ref: null
});

export const createElement = (type: ElementType, config: Props | null, ...args: any[]): AnuElement => {
    const key = isNotNullish(config) && isNotNullish(config.key) ? String(config.key) : null;
    const ref = isNotNullish(config) && isNotNullish(config.ref) ? config.ref : null;
    const props: Props = Object.assign({}, config);
    delete props.key;
    delete props.ref;

    if (args.length === 1) {
        props.children = args[0];
    } else if (args.length > 1) {
        props.children = args;
    }

    return { type, props, key, ref };
};

const flattenChildren = (children: AnuNode, acc: AnuChild[] = []): AnuChild[] => {
    if (Array.isArray(children)) {
        for (const child of children) {
            flattenChildren(child, acc);
        }
    } else if (isNotNullish(children) && typeof children !== 'boolean') {
        acc.push(children);
    }

    return acc;
};

export const toChildArray = (children: AnuNode): AnuChild[] => flattenChildren(children);

const toElement = (child: any): AnuElement =>
    typeof child === 'function'
        ? createElement(child, { ...(child.props || {}) })
        : child instanceof Object
          ? (child as AnuElement)
          : createTextElement(child as string | number);

export type ChildSlot = { element: AnuElement; slot: string };

const collectSlots = (children: AnuNode[], scope: string, acc: ChildSlot[]): ChildSlot[] => {
    children.forEach((child, index) => {
        if (Array.isArray(child)) {
            collectSlots(child, `${scope}${index}/`, acc);
        } else if (isNotNullish(child) && typeof child !== 'boolean') {
            const element = toElement(child);

            acc.push({ element, slot: `${scope}${isNotNullish(element.key) ? `$${element.key}` : index}` });
        }
    });

    return acc;
};

export const toSlots = (children: AnuNode): ChildSlot[] =>
    collectSlots(Array.isArray(children) ? children : [children], '', []);

export const cloneElement = (element: AnuElement, config?: Props | null, ...args: any[]): AnuElement => {
    const props: Props = Object.assign({}, element.props, config || {});

    if (args.length === 1) {
        props.children = args[0];
    } else if (args.length > 1) {
        props.children = args;
    }

    const key = isNotNullish(config) && isNotNullish(config.key) ? String(config.key) : element.key;
    const ref = isNotNullish(config) && isNotNullish(config.ref) ? config.ref : element.ref;
    delete props.key;
    delete props.ref;

    return { type: element.type, props, key, ref };
};

export const isValidElement = (value: unknown): value is AnuElement =>
    typeof value === 'object' && value !== null && 'type' in value && 'props' in value;

const collectChildren = (children: AnuNode): { child: AnuChild; slot: string }[] => {
    const slots = toSlots(children);

    return toChildArray(children).map((child, index) => ({ child, slot: slots[index].slot }));
};

const withKey = <T>(value: T, key: string): T => (isValidElement(value) ? { ...value, key } : value);

export const Children = {
    toArray: (children: AnuNode): AnuChild[] =>
        collectChildren(children).map(({ child, slot }) => withKey(child, slot)),
    count: (children: AnuNode): number => toChildArray(children).length,
    only: (children: AnuNode): AnuElement => {
        const childArray = toChildArray(children);
        const onlyChild = childArray[0];

        if (childArray.length !== 1 || !isValidElement(onlyChild)) {
            throw new Error('Children.only expected to receive a single element child.');
        }

        return onlyChild;
    },
    map: <T>(children: AnuNode, fn: (child: AnuChild, index: number) => T | readonly T[]): T[] => {
        const results: T[] = [];

        collectChildren(children).forEach(({ child, slot }, index) => {
            const result = fn(child, index);

            if (Array.isArray(result)) {
                collectChildren(result).forEach(({ child: item, slot: place }) => {
                    results.push(withKey(item as T, `${slot}/${place}`));
                });

                return;
            }

            const childKey = isValidElement(child) ? child.key : null;
            const resultKey = isValidElement(result) ? result.key : null;
            const ownKey = isNotNullish(resultKey) && resultKey !== childKey ? `${resultKey}/` : '';
            results.push(withKey(result as T, `${ownKey}${slot}`));
        });

        return results;
    },
    forEach: (children: AnuNode, fn: (child: AnuChild, index: number) => void): void => {
        toChildArray(children).forEach(fn);
    }
};
