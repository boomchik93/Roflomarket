export class HttpError extends Error {
  constructor(public status: number, public code: string, public field?: string, public quote?: unknown) {
    super(code);
  }
}
