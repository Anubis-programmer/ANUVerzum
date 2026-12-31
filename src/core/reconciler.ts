import { createDomElement, updateDomProperties, isSvgDom } from './domUtils';
import { AnuElement, AnuNode, ElementType, Props, Ref, PORTAL_ELEMENT, toSlots } from './elements';
import { isNotNullish } from '../misc/utils';

const HOST_COMPONENT = 'host';
const CLASS_COMPONENT = 'class';
const FUNCTION_COMPONENT = 'function';
const HOST_ROOT = 'root';
const PORTAL = 'portal';

type FiberTag =
    | typeof HOST_COMPONENT
    | typeof CLASS_COMPONENT
    | typeof FUNCTION_COMPONENT
    | typeof HOST_ROOT
    | typeof PORTAL;

const PLACEMENT = 1;
const DELETION = 2;
const UPDATE = 3;
const MOVE = 4;

type EffectTag = typeof PLACEMENT | typeof DELETION | typeof UPDATE | typeof MOVE;

type StateUpdate = Record<string, any> | ((prevState: any, prevProps: any) => any);

type Fiber = {
    type?: ElementType;
    tag: FiberTag;
    key?: string | null;
    slot: string;
    ref?: Ref<any> | null;
    stateNode?: any;
    props: Props;
    parent?: Fiber;
    child?: Fiber;
    sibling?: Fiber;
    alternate?: Fiber;
    effects?: Fiber[];
    effectTag?: EffectTag | null;
    moved?: boolean;
    stateUpdates?: StateUpdate[];
    prevState?: Record<string, any>;
};

type QueuedUpdate =
    | { from: typeof HOST_ROOT; dom: Element; newProps: Props; instance?: undefined }
    | { from: typeof CLASS_COMPONENT; instance: any; stateUpdate: StateUpdate };

const updateQueue: QueuedUpdate[] = [];

let nextUnitOfWork: Fiber | null | undefined = null;
let pendingCommit: Fiber | null = null;
let isWorking = false;

const boundariesHandlingError = new Set<any>();

const isErrorBoundary = (fiber: Fiber): boolean => {
    if (fiber.tag !== CLASS_COMPONENT || !fiber.type) {
        return false;
    }

    const ctor = fiber.type as any;

    return (
        typeof ctor.getDerivedStateFromError === 'function' || typeof ctor.prototype?.componentDidCatch === 'function'
    );
};

const findErrorBoundary = (start: Fiber | undefined, skip?: Set<any>): Fiber | null => {
    let node: Fiber | undefined = start;

    while (node) {
        if (isErrorBoundary(node) && !(skip && skip.has(node.stateNode))) {
            return node;
        }

        node = node.parent;
    }

    return null;
};

const getComponentName = (fiber: Fiber): string => {
    const type = fiber.type as any;

    if (typeof type === 'function') {
        return type.name || 'Anonymous';
    }

    if (typeof type === 'string') {
        return type;
    }

    return 'Unknown';
};

const buildComponentStack = (fiber: Fiber | null | undefined): string => {
    const lines: string[] = [];
    let node: Fiber | null | undefined = fiber;

    while (node) {
        if (node.tag === CLASS_COMPONENT || node.tag === FUNCTION_COMPONENT || node.tag === HOST_COMPONENT) {
            lines.push(`    in ${getComponentName(node)}`);
        }

        node = node.parent;
    }

    return `\n${lines.join('\n')}`;
};

const rollBackAbortedWork = (top: Fiber): void => {
    const stack: Array<Fiber | undefined> = [top.child];

    while (stack.length > 0) {
        const fiber = stack.pop();

        if (!fiber) {
            continue;
        }

        stack.push(fiber.sibling, fiber.child);

        if (!fiber.alternate) {
            if (fiber.tag === CLASS_COMPONENT && fiber.stateNode) {
                fiber.stateNode.__fiber = null;
            }

            continue;
        }

        if (fiber.tag === FUNCTION_COMPONENT) {
            fiber.stateNode.props = fiber.alternate.props;
        } else if (fiber.tag === CLASS_COMPONENT && fiber.prevState) {
            fiber.stateNode.props = fiber.alternate.props;
            fiber.stateNode.state = fiber.prevState;
            fiber.stateNode.__fiber = fiber.alternate;
        }
    }
};

const handleRenderError = (failedFiber: Fiber | null | undefined, error: unknown): Fiber => {
    const boundary = failedFiber ? findErrorBoundary(failedFiber.parent, boundariesHandlingError) : null;

    if (!boundary) {
        if (failedFiber) {
            rollBackAbortedWork(getRoot(failedFiber));
        }

        boundariesHandlingError.clear();
        nextUnitOfWork = null;
        pendingCommit = null;
        throw error;
    }

    const instance = boundary.stateNode;
    const ctor = boundary.type as any;
    boundariesHandlingError.add(instance);

    const patch = typeof ctor.getDerivedStateFromError === 'function' ? ctor.getDerivedStateFromError(error) : null;

    if (typeof instance.componentDidCatch === 'function') {
        const info = { componentStack: buildComponentStack(failedFiber) };
        componentLifecyclesQueue.push({
            fn: () => instance.componentDidCatch(error, info),
            params: {}
        });
    }

    rollBackAbortedWork(boundary);
    boundary.stateUpdates = [patch || {}];
    boundary.child = undefined;
    boundary.effects = [];
    pendingCommit = null;

    return boundary;
};

const handleCommitError = (fiber: Fiber | undefined, error: unknown): void => {
    const boundary = fiber ? findErrorBoundary(fiber.parent) : null;

    if (!boundary) {
        console.error(error);

        return;
    }

    const instance = boundary.stateNode;
    const ctor = boundary.type as any;
    const patch = typeof ctor.getDerivedStateFromError === 'function' ? ctor.getDerivedStateFromError(error) : null;

    if (typeof instance.componentDidCatch === 'function') {
        try {
            instance.componentDidCatch(error, { componentStack: buildComponentStack(fiber) });
        } catch (callbackError) {
            console.error(callbackError);
        }
    }

    updateQueue.push({
        from: CLASS_COMPONENT,
        instance,
        stateUpdate: patch || {}
    });
};

const getRoot = (fiber: Fiber): Fiber => {
    let node = fiber;

    while (node.parent) {
        node = node.parent;
    }

    return node;
};

const getUpdateRoot = (update: QueuedUpdate): Fiber =>
    update.from === HOST_ROOT ? (update.dom as any)._rootContainerFiber : getRoot(update.instance.__fiber);

const getUpdateContainer = (update: QueuedUpdate): Element =>
    update.from === HOST_ROOT ? update.dom : getUpdateRoot(update).stateNode;

const resetNextUnitOfWork = (): void => {
    const updates = updateQueue.splice(0).filter(({ from, instance }) => from === HOST_ROOT || instance.__fiber);

    if (updates.length === 0) {
        return;
    }

    const container = getUpdateContainer(updates[0]);
    const root = getUpdateRoot(updates[0]);
    let newProps: Props | undefined;

    updates.forEach((update) => {
        if (getUpdateContainer(update) !== container) {
            updateQueue.push(update);
        } else if (update.from === HOST_ROOT) {
            newProps = update.newProps;
        } else {
            const fiber: Fiber = update.instance.__fiber;
            fiber.stateUpdates = fiber.stateUpdates || [];
            fiber.stateUpdates.push(update.stateUpdate);
        }
    });

    nextUnitOfWork = {
        tag: HOST_ROOT,
        slot: '',
        stateNode: container,
        props: newProps || root.props,
        alternate: root
    };
};

const workLoop = (): void => {
    const wasWorking = isWorking;
    isWorking = true;

    try {
        if (!nextUnitOfWork) {
            resetNextUnitOfWork();
        }

        while (nextUnitOfWork) {
            try {
                nextUnitOfWork = performUnitOfWork(nextUnitOfWork);
            } catch (error) {
                nextUnitOfWork = handleRenderError(nextUnitOfWork, error);
            }
        }

        if (pendingCommit) {
            commitAllWork(pendingCommit);
        }
    } finally {
        isWorking = wasWorking;
    }
};

const performWork = (): void => {
    try {
        workLoop();
    } catch (error) {
        nextUnitOfWork = null;
        pendingCommit = null;
        throw error;
    } finally {
        if (updateQueue.length > 0) {
            scheduleWork();
        }
    }
};

const createMacroTaskScheduler = (): (() => void) => {
    let scheduled = false;

    const flush = (): void => {
        scheduled = false;
        performWork();
    };

    let post: () => void;

    if (typeof MessageChannel !== 'undefined') {
        const channel = new MessageChannel();
        channel.port1.onmessage = flush;
        post = () => channel.port2.postMessage(null);
    } else {
        post = () => {
            setTimeout(flush, 0);
        };
    }

    return () => {
        if (scheduled) {
            return;
        }

        scheduled = true;
        post();
    };
};

const defaultScheduleWork = createMacroTaskScheduler();

let scheduleWork: () => void = defaultScheduleWork;

const USER_EVENTS = [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
    'click',
    'dblclick',
    'keydown',
    'keyup',
    'beforeinput',
    'submit',
    'paste',
    'cut',
    'compositionstart'
];

const MAX_PASSES_BEFORE_EVENT = 50;

const finishWorkBeforeEvent = (event: Event): void => {
    if (!event.isTrusted || isWorking) {
        return;
    }

    for (let pass = 0; pass < MAX_PASSES_BEFORE_EVENT && updateQueue.length > 0; pass++) {
        performWork();
    }
};

if (typeof window !== 'undefined') {
    USER_EVENTS.forEach((type) =>
        window.addEventListener(type, finishWorkBeforeEvent, { capture: true, passive: true })
    );
}

const performUnitOfWork = (wipFiber: Fiber): Fiber | undefined => {
    beginWork(wipFiber);

    if (wipFiber.child) {
        return wipFiber.child;
    }

    let unitOfWork: Fiber | undefined = wipFiber;

    while (unitOfWork) {
        completeWork(unitOfWork);

        if (unitOfWork.sibling) {
            return unitOfWork.sibling;
        }

        unitOfWork = unitOfWork.parent;
    }

    return undefined;
};

const beginWork = (wipFiber: Fiber): void => {
    if (wipFiber.tag === CLASS_COMPONENT) {
        updateClassComponent(wipFiber);
    } else if (wipFiber.tag === FUNCTION_COMPONENT) {
        updateFunctionComponent(wipFiber);
    } else if (wipFiber.tag === PORTAL) {
        updatePortalComponent(wipFiber);
    } else {
        updateHostComponent(wipFiber);
    }
};

const updatePortalComponent = (wipFiber: Fiber): void => {
    wipFiber.stateNode = wipFiber.props.container;
    reconcileChildrenArray(wipFiber, wipFiber.props.children);
};

const getHostParentDom = (fiber: Fiber): Node | null => {
    let parent = fiber.parent;

    while (parent && (parent.tag === CLASS_COMPONENT || parent.tag === FUNCTION_COMPONENT)) {
        parent = parent.parent;
    }

    return parent ? (parent.stateNode as Node) : null;
};

const updateHostComponent = (wipFiber: Fiber): void => {
    if (!wipFiber.stateNode) {
        wipFiber.stateNode = createDomElement(wipFiber as any, getHostParentDom(wipFiber));
    }

    const newChildElements = wipFiber.props.children;
    reconcileChildrenArray(wipFiber, newChildElements);
};

const updateFunctionComponent = (wipFiber: Fiber): void => {
    let instance = wipFiber.stateNode || null;

    if (instance === null) {
        instance = wipFiber.stateNode = { props: wipFiber.props, render: wipFiber.type };
    } else if (wipFiber.props === instance.props) {
        cloneChildFibers(wipFiber);

        return;
    } else if ((wipFiber.type as any).__isMemo && (wipFiber.type as any).__areEqual(instance.props, wipFiber.props)) {
        cloneChildFibers(wipFiber);

        return;
    }

    instance.props = wipFiber.props;
    instance.render = wipFiber.type;
    const newChildElements = instance.render(wipFiber.props);
    reconcileChildrenArray(wipFiber, newChildElements);
};

const createInstance = (fiber: Fiber): any => {
    const context = Object.assign({}, fiber.stateNode ? { ...fiber.stateNode.context } : {});
    const instance = new (fiber.type as any)(fiber.props, context);
    instance.__fiber = fiber;

    return instance;
};

const updateClassComponent = (wipFiber: Fiber): void => {
    let instance = wipFiber.stateNode || null;
    const isInitialMount = instance === null;

    if (instance === null) {
        const stateNode = createInstance(wipFiber);
        stateNode.context = { ...stateNode.context };
        instance = wipFiber.stateNode = stateNode;
        wipFiber.stateNode.setState = wipFiber.stateNode.setState.bind(wipFiber.stateNode);

        if ((wipFiber.type as any).prototype.componentDidMount) {
            wipFiber.stateNode.componentDidMount = wipFiber.stateNode.componentDidMount.bind(wipFiber.stateNode);
        }

        if ((wipFiber.type as any).prototype.componentDidUpdate) {
            wipFiber.stateNode.componentDidUpdate = wipFiber.stateNode.componentDidUpdate.bind(wipFiber.stateNode);
        }

        if ((wipFiber.type as any).prototype.componentWillUnmount) {
            wipFiber.stateNode.componentWillUnmount = wipFiber.stateNode.componentWillUnmount.bind(wipFiber.stateNode);
        }
    } else if (wipFiber.props === instance.props && !wipFiber.stateUpdates) {
        wipFiber.prevState = wipFiber.prevState || { ...instance.state };
        wipFiber.effectTag = wipFiber.moved ? MOVE : null;
        cloneChildFibers(wipFiber);

        return;
    }

    const nextProps = wipFiber.props;
    const nextState = { ...instance.state };
    wipFiber.stateUpdates?.forEach((update) => {
        Object.assign(nextState, typeof update === 'function' ? update({ ...nextState }, nextProps) : update);
    });

    if (
        !isInitialMount &&
        typeof instance.shouldComponentUpdate === 'function' &&
        instance.shouldComponentUpdate(nextProps, nextState) === false
    ) {
        wipFiber.prevState = wipFiber.prevState || { ...instance.state };
        instance.props = nextProps;
        instance.state = nextState;
        wipFiber.stateUpdates = undefined;
        wipFiber.effectTag = wipFiber.moved ? MOVE : null;
        wipFiber.stateNode.__fiber = wipFiber;
        cloneChildFibers(wipFiber);

        return;
    }

    if (!isInitialMount && wipFiber.effectTag !== PLACEMENT) {
        wipFiber.effectTag = UPDATE;
    }

    wipFiber.prevState = wipFiber.prevState || { ...instance.state };
    instance.props = nextProps;
    instance.state = nextState;
    wipFiber.stateUpdates = undefined;
    wipFiber.stateNode.__fiber = wipFiber;
    const newChildElements = wipFiber.stateNode.render();
    reconcileChildrenArray(wipFiber, newChildElements);
};

const getTag = (element: AnuElement): FiberTag => {
    if (element.type === PORTAL_ELEMENT) {
        return PORTAL;
    }

    if (typeof element.type === 'string') {
        return HOST_COMPONENT;
    }

    if (
        typeof element.type === 'function' &&
        !(element.type as any).isAnuComponent &&
        !(element.type as any).prototype?.render
    ) {
        return FUNCTION_COMPONENT;
    }

    return CLASS_COMPONENT;
};

const reconcileChildrenArray = (wipFiber: Fiber, newChildElements: any): void => {
    const slots = toSlots(newChildElements);
    const oldFiberMap = new Map<string, { fiber: Fiber; index: number }>();
    let oldFiber: Fiber | undefined = wipFiber.alternate ? wipFiber.alternate.child : undefined;
    let oldIndex = 0;

    while (oldFiber) {
        oldFiberMap.set(oldFiber.slot, { fiber: oldFiber, index: oldIndex });
        oldFiber = oldFiber.sibling;
        oldIndex++;
    }

    let prevFiber: Fiber | undefined;
    let lastPlacedIndex = 0;

    for (let i = 0; i < slots.length; i++) {
        const { element, slot } = slots[i];
        const matched = oldFiberMap.get(slot);
        const matchedOldFiber = matched?.fiber;
        const sameType = matchedOldFiber !== undefined && element.type === matchedOldFiber.type;
        let newFiber: Fiber;

        if (sameType && matched && matchedOldFiber) {
            newFiber = {
                type: matchedOldFiber.type,
                tag: matchedOldFiber.tag,
                key: matchedOldFiber.key,
                slot,
                ref: element.ref,
                stateNode: matchedOldFiber.stateNode,
                props: element.props,
                parent: wipFiber,
                alternate: matchedOldFiber,
                stateUpdates: matchedOldFiber.stateUpdates,
                effectTag: UPDATE
            };

            if (matched.index < lastPlacedIndex) {
                newFiber.moved = true;
            } else {
                lastPlacedIndex = matched.index;
            }

            oldFiberMap.delete(slot);
        } else {
            if (matchedOldFiber) {
                matchedOldFiber.effectTag = DELETION;
                wipFiber.effects = wipFiber.effects || [];
                wipFiber.effects.push(matchedOldFiber);
                oldFiberMap.delete(slot);
            }

            newFiber = {
                type: element.type,
                tag: getTag(element),
                key: element.key,
                slot,
                ref: element.ref,
                props: element.props,
                parent: wipFiber,
                effectTag: PLACEMENT
            };
        }

        if (i === 0) {
            wipFiber.child = newFiber;
        } else if (prevFiber) {
            prevFiber.sibling = newFiber;
        }

        prevFiber = newFiber;
    }

    oldFiberMap.forEach(({ fiber }) => {
        fiber.effectTag = DELETION;
        wipFiber.effects = wipFiber.effects || [];
        wipFiber.effects.push(fiber);
    });
};

const getFirstHostNode = (fiber: Fiber): Node | null => {
    if (fiber.tag === PORTAL || fiber.effectTag === PLACEMENT || fiber.moved) {
        return null;
    }

    if (fiber.tag === HOST_COMPONENT) {
        return fiber.stateNode ? (fiber.stateNode as Node) : null;
    }

    let child: Fiber | undefined = fiber.child;

    while (child) {
        const node = getFirstHostNode(child);

        if (node) {
            return node;
        }

        child = child.sibling;
    }

    return null;
};

const getNextHostNode = (fiber: Fiber, domParent: HTMLElement): Node | null => {
    let node: Fiber | undefined = fiber;

    while (node) {
        let sibling: Fiber | undefined = node.sibling;

        while (sibling) {
            const hostNode = getFirstHostNode(sibling);

            if (hostNode && (hostNode as HTMLElement).parentNode === domParent) {
                return hostNode;
            }

            sibling = sibling.sibling;
        }

        const parent: Fiber | undefined = node.parent;

        if (!parent || (parent.tag !== CLASS_COMPONENT && parent.tag !== FUNCTION_COMPONENT)) {
            break;
        }

        node = parent;
    }

    return null;
};

const cloneChildFibers = (parentFiber: Fiber): void => {
    const oldFiber = parentFiber.alternate;

    if (!oldFiber?.child) {
        return;
    }

    let oldChild: Fiber | undefined = oldFiber.child;
    let prevChild: Fiber | undefined;

    while (oldChild) {
        const newChild: Fiber = {
            type: oldChild.type,
            tag: oldChild.tag,
            key: oldChild.key,
            slot: oldChild.slot,
            ref: oldChild.ref,
            stateNode: oldChild.stateNode,
            props: oldChild.props,
            stateUpdates: oldChild.stateUpdates,
            alternate: oldChild,
            parent: parentFiber
        };

        if (prevChild) {
            prevChild.sibling = newChild;
        } else {
            parentFiber.child = newChild;
        }

        prevChild = newChild;
        oldChild = oldChild.sibling;
    }
};

const completeWork = (fiber: Fiber): void => {
    if (fiber.tag === CLASS_COMPONENT) {
        fiber.stateNode.__fiber = fiber;
    }

    if (fiber.parent) {
        const childEffects = fiber.effects || [];
        const thisEffect = isNotNullish(fiber.effectTag) ? [fiber] : [];
        const parentEffects = fiber.parent.effects || [];
        fiber.parent.effects = parentEffects.concat(childEffects, thisEffect);
    } else {
        pendingCommit = fiber;
    }
};

type LifecycleEntry = {
    fn: (prevProps?: any, prevState?: any) => void;
    params: { prevProps?: any; prevState?: any };
    fiber?: Fiber;
};

const componentLifecyclesQueue: LifecycleEntry[] = [];

const flushComponentLifecyclesQueue = (): void => {
    while (componentLifecyclesQueue.length > 0) {
        const {
            fn,
            params: { prevProps, prevState },
            fiber
        } = componentLifecyclesQueue.shift()!;

        try {
            fn(prevProps, prevState);
        } catch (error) {
            handleCommitError(fiber, error);
        }
    }
};

const commitAllWork = (fiber: Fiber): void => {
    (fiber.effects || []).forEach(commitWork);

    (fiber.stateNode as any)._rootContainerFiber = fiber;
    nextUnitOfWork = null;
    pendingCommit = null;
    boundariesHandlingError.clear();

    flushComponentLifecyclesQueue();
};

const commitWork = (effect: Fiber): void => {
    if (effect.tag === HOST_ROOT) {
        return;
    }

    let domParentFiber = effect.parent!;

    while (domParentFiber.tag === CLASS_COMPONENT || domParentFiber.tag === FUNCTION_COMPONENT) {
        domParentFiber = domParentFiber.parent!;
    }

    const domParent = domParentFiber.stateNode as HTMLElement;

    if (effect.effectTag === PLACEMENT) {
        if (effect.tag === HOST_COMPONENT) {
            const nextDomSibling = getNextHostNode(effect, domParent);

            if (nextDomSibling) {
                domParent.insertBefore(effect.stateNode, nextDomSibling);
            } else {
                domParent.appendChild(effect.stateNode);
            }

            if (effect.ref) {
                effect.ref.current = effect.stateNode;
            }
        } else if (effect.tag === CLASS_COMPONENT) {
            if (effect.stateNode.componentDidMount) {
                componentLifecyclesQueue.push({
                    fn: effect.stateNode.componentDidMount,
                    params: {},
                    fiber: effect
                });
            }
        }
    } else if (effect.effectTag === UPDATE) {
        if (effect.moved) {
            insertFiberDom(effect, domParent, getNextHostNode(effect, domParent));
        }

        if (effect && effect.stateNode && effect.alternate && effect.alternate.props && effect.props) {
            if (effect.tag === HOST_COMPONENT) {
                updateDomProperties(effect.stateNode, effect.alternate.props, effect.props, isSvgDom(effect.stateNode));

                if (effect.ref) {
                    effect.ref.current = effect.stateNode;
                }
            } else if (effect.tag === CLASS_COMPONENT) {
                if (effect.stateNode.componentDidUpdate) {
                    componentLifecyclesQueue.push({
                        fn: effect.stateNode.componentDidUpdate,
                        params: {
                            prevProps: effect.alternate?.props,
                            prevState: effect.prevState
                        },
                        fiber: effect
                    });
                }
            }
        }
    } else if (effect.effectTag === MOVE) {
        insertFiberDom(effect, domParent, getNextHostNode(effect, domParent));
    } else if (effect.effectTag === DELETION) {
        commitDeletion(effect, domParent);
    }
};

const insertFiberDom = (fiber: Fiber, domParent: HTMLElement, nextDomSibling: Node | null): void => {
    if (fiber.tag === PORTAL) {
        return;
    }

    if (fiber.tag === HOST_COMPONENT) {
        if (nextDomSibling) {
            domParent.insertBefore(fiber.stateNode, nextDomSibling);
        } else {
            domParent.appendChild(fiber.stateNode);
        }

        return;
    }

    let child: Fiber | undefined = fiber.child;

    while (child) {
        insertFiberDom(child, domParent, nextDomSibling);
        child = child.sibling;
    }
};

const collectClassComponents = (fiber: Fiber): Fiber[] => {
    const result: Fiber[] = [];
    const stack: Fiber[] = [fiber];

    while (stack.length > 0) {
        const node = stack.pop()!;
        let child = node.child;

        while (child) {
            stack.push(child);
            child = child.sibling;
        }

        if (node.tag === CLASS_COMPONENT) {
            result.push(node);
        }
    }

    return result.reverse();
};

const commitDeletion = (fiber: Fiber, domParent: HTMLElement): void => {
    collectClassComponents(fiber).forEach((node) => {
        if (node.stateNode.componentWillUnmount) {
            try {
                node.stateNode.componentWillUnmount();
            } catch (err) {
                console.error(err);
            }
        }

        node.stateNode.__fiber = null;
    });

    removeFiberDom(fiber, domParent);
};

const removeFiberDom = (fiber: Fiber, domParent: HTMLElement): void => {
    if (fiber.tag === PORTAL) {
        let child: Fiber | undefined = fiber.child;

        while (child) {
            removeFiberDom(child, fiber.stateNode as HTMLElement);
            child = child.sibling;
        }

        return;
    }

    if (fiber.tag === HOST_COMPONENT) {
        let child: Fiber | undefined = fiber.child;

        while (child) {
            removeFiberDom(child, fiber.stateNode as HTMLElement);
            child = child.sibling;
        }

        if (domParent.contains(fiber.stateNode)) {
            domParent.removeChild(fiber.stateNode);
        }

        return;
    }

    let child: Fiber | undefined = fiber.child;

    while (child) {
        removeFiberDom(child, domParent);
        child = child.sibling;
    }
};

export const createRef = <T = any>(): Ref<T> => ({
    current: null
});

export const createPortal = (children: AnuNode, container: Element): AnuElement => ({
    type: PORTAL_ELEMENT,
    props: { children, container },
    key: null,
    ref: null
});

export const scheduleUpdate = (instance: any, stateUpdate: StateUpdate): void => {
    updateQueue.push({ from: CLASS_COMPONENT, instance, stateUpdate });
    scheduleWork();
};

export const render = (elements: AnuElement | AnuElement[], containerDom: Element): void => {
    updateQueue.push({
        from: HOST_ROOT,
        dom: containerDom,
        newProps: { children: Array.isArray(elements) ? elements : [elements] }
    });

    scheduleWork();
};

export const unmountComponentAtNode = (containerDom: Element): void => {
    if (!(containerDom as any)._rootContainerFiber) {
        return;
    }

    updateQueue.push({
        from: HOST_ROOT,
        dom: containerDom,
        newProps: { children: [] }
    });
    scheduleWork();
};

export const __testing = {
    flushSync(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }

        while (updateQueue.length > 0 || isNotNullish(nextUnitOfWork)) {
            workLoop();
        }

        nextUnitOfWork = null;
        pendingCommit = null;
    },
    installSyncScheduler(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }

        scheduleWork = performWork;
    },
    uninstallSyncScheduler(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }

        scheduleWork = defaultScheduleWork;
    },
    resetGlobals(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }

        updateQueue.length = 0;
        componentLifecyclesQueue.length = 0;
        nextUnitOfWork = null;
        pendingCommit = null;
        boundariesHandlingError.clear();
    }
};
