export type EvaluationErrorCode =
  | "INVALID_MANIFEST"
  | "INVALID_STATE"
  | "UNSUPPORTED_CHECK";

export class EvaluationError extends Error {
  readonly code: EvaluationErrorCode;

  constructor(code: EvaluationErrorCode, message: string) {
    super(message);
    this.name = "EvaluationError";
    this.code = code;
  }
}
