/** An error whose message is safe to show to the user. */
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = 'ERROR',
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, msg, 'BAD_REQUEST', details);
export const unauthorized = (msg = 'Please log in to continue.') => new AppError(401, msg, 'UNAUTHORIZED');
export const forbidden = (msg = 'You do not have access to this resource.') => new AppError(403, msg, 'FORBIDDEN');
// Ownership failures are reported as 404 so we don't leak that a resource exists.
export const notFound = (what = 'Resource') => new AppError(404, `${what} not found.`, 'NOT_FOUND');
export const conflict = (msg: string) => new AppError(409, msg, 'CONFLICT');

export const AI_NOT_CONFIGURED_MESSAGE =
  'AI is not configured. Set OPENAI_API_KEY (or the free GROQ_API_KEY) in the project .env file and restart the backend.';
export const aiNotConfigured = () => new AppError(503, AI_NOT_CONFIGURED_MESSAGE, 'AI_NOT_CONFIGURED');
