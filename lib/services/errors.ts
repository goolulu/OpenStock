export type DomainErrorCode = 'INVALID_ARGUMENT' | 'FORBIDDEN' | 'NOT_FOUND' | 'ALREADY_EXISTS'
    | 'LIMIT_EXCEEDED' | 'FEATURE_DISABLED' | 'UNSUPPORTED_SYMBOL' | 'IDEMPOTENCY_CONFLICT' | 'INTERNAL_ERROR';

export class DomainError extends Error {
    constructor(public readonly code: DomainErrorCode, message: string) { super(message); }
}
export const isDuplicateKey = (error: unknown) => (error as { code?: number })?.code === 11000;
export const isObjectId = (id: unknown): id is string => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);

export function toolFailure(error: unknown) {
    const detail = error instanceof DomainError
        ? { code: error.code, message: error.message }
        : { code: 'INTERNAL_ERROR' as const, message: 'The operation could not be completed. Try again.' };
    const result = { error: detail };
    return { isError: true, structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
}
