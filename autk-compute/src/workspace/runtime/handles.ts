// A workspace handle is also a plain object. Never serialize its dimensions as learned data.
const handles = new WeakSet<object>();
export function markMatrix<T extends object>(handle: T) {
    handles.add(handle);
    return handle;
}
export function isMatrix(value: unknown) {
    return typeof value === 'object' && value !== null && handles.has(value);
}
