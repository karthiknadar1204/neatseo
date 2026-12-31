export class ResearchInterrupted extends Error {}
export class ResearchPaused extends ResearchInterrupted {}
export class ResearchWaiting extends ResearchPaused {
  constructor(
    readonly nextAt: Date,
    message: string,
  ) {
    super(message);
  }

  static forModel() {
    return new ResearchWaiting(
      new Date(Date.now() + 10000),
      "Waiting for an active model request",
    );
  }

  static forReceipt(nextAt: Date) {
    return new ResearchWaiting(nextAt, "Waiting for a saved provider receipt");
  }
}
