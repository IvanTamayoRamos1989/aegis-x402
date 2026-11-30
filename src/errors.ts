export class AegisHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message ?? code);
    this.name = "AegisHttpError";
  }
}
