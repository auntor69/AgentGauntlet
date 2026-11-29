export type BundleErrorCode =
  | "BUNDLE_INVALID"
  | "BUNDLE_SEAL_FAILED"
  | "BUNDLE_UNSEALED";

export class BundleError extends Error {
  readonly code: BundleErrorCode;

  constructor(
    code: BundleErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "BundleError";
    this.code = code;
  }
}
