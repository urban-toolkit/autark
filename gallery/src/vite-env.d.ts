/// <reference types="vite/client" />
/// <reference types="@urban-toolkit/autk-db/vite/client" />

declare module '*.wgsl' {
    const src: string;
    export default src;
}
