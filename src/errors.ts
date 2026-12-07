export type FieldErrors = Record<string, string>;

export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors: FieldErrors | undefined;

  constructor(status: number, code: string, message: string, fieldErrors?: FieldErrors) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const unauthorized = () => new ApiError(401, "UNAUTHORIZED", "Жүйеге кіру қажет.");
export const forbidden = () => new ApiError(403, "FORBIDDEN", "Бұл әрекетке рұқсатыңыз жоқ.");
export const notFound = () => new ApiError(404, "NOT_FOUND", "Дерек табылмады.");
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const invalid = (fieldErrors: FieldErrors) =>
  new ApiError(422, "VALIDATION_FAILED", "Өрістерді тексеріңіз.", fieldErrors);
