import { onTestFinished } from 'vitest';
import { registeredTransform, registerTransform, unregisterTransform, type TransformDefinition } from '../../src';

/** Register a temporary transform only for the lifetime of the current test. */
export function register(definition: TransformDefinition): void {
    registerTransform(definition);
    onTestFinished(() => { unregisterTransform(definition.name); });
}

export const copyOf = (builtIn: string, name: string): TransformDefinition => ({ ...registeredTransform(builtIn), name });
