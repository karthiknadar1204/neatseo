export class ResearchInterrupted extends Error {}
export class ResearchPaused extends ResearchInterrupted {}
export class ResearchWaiting extends ResearchPaused {
  constructor(
    readonly nextAt: Date,
    reason: string,
  ) {
    super(reason);
  }
}
