declare module 'node-forge/lib/sha256' {
  export function create(): {
    update(bytes: string): void;
    digest(): { toHex(): string };
  };
}

declare module 'node-forge/lib/util' {
  export const binary: { raw: { encode(bytes: Uint8Array): string } };
}
