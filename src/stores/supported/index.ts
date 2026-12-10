/// <reference types="vite/client" />
/** The raw content of every `./*.json` in this folder: the stores shipped with the program as recipes. Validated by `sanitizeSupported`. */
const modules = import.meta.glob('./*.json', { eager: true, import: 'default' });

export const supportedRaw: unknown[] = Object.values(modules);
