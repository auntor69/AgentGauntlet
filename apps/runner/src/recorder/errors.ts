export type RecorderErrorCode =
  | "INVALID_EVENT"
  | "INVALID_CHAIN"
  | "INVALID_RUN_ID"
  | "INVALID_ARTIFACT"
  | "INVALID_FRAME"
  | "UNSAFE_PATH"
  | "ARTIFACT_CONFLICT"
  | "RECORDER_CLOSED";

export class RecorderError extends Error {
  readonly code: RecorderErrorCode;

  constructor(
    code: RecorderErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RecorderError";
    this.code = code;
  }
}
