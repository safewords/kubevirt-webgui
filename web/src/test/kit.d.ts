/** The shared Storybook kit is plain JavaScript. These are the parts this app uses. */
declare module '*/kit/mockSocket.js' {
  export interface MockSocket extends EventTarget {
    url: string
    readyState: number
    /** What the app sent. */
    sent: unknown[]
    send(data: unknown): void
    /** The server speaks. Objects are sent as JSON. */
    receive(data: unknown, type?: string): void
    close(code?: number, reason?: string): void
    /** The connection is lost. */
    drop(): void
  }
  export const sockets: MockSocket[]
  export function resetSockets(): void
}
declare module '*/kit/mockApi.js' {
  export const requests: Array<{ method: string; path: string; query?: Record<string, string>; body: unknown }>
  export const ok: (body?: unknown, headers?: Record<string, string>) => object
  export const fail: (status: number, message?: string) => object
  export const never: () => null
  export const offline: () => null
  export function useApi(handlers?: Record<string, unknown>): void
  export function unhandledRequests(): string[]
  export function apiSettled(timeoutMs?: number): Promise<void>
}
declare module '*/kit/checks.js' {
  export const ACCESSIBILITY: { test: 'error'; options: { runOnly: string[] } }
  export function watchForProblems(app: unknown): void
  export function problem(message: string): void
  export function checkStory(context: unknown, unhandled: string[], theme?: { setDark?: (dark: boolean) => void }): Promise<void>
}
declare module '*/kit/user.js' {
  import type { UserEvent } from 'vitest/browser'
  /** Real keys and clicks in the tests; the simulated ones in Storybook itself. */
  export function realUser(): Promise<UserEvent>
}
declare module '*/kit/missingStories.js' {
  export function missingStories(root: string, globs?: string[]): string[]
}
