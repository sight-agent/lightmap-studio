declare const __dirname: string;

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readFileSync(path: string): {
    readonly length: number;
    [index: number]: number;
    subarray(start?: number, end?: number): { toString(encoding: 'ascii' | 'utf8'): string };
    readUInt32BE(offset: number): number;
  };
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}
