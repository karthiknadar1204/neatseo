import type {
  PageFormat,
  PageTemplate,
  Qualification,
  RepositoryReview,
  SetupLaunch,
  SetupPreferences,
  SetupRepository,
} from "@repo/contracts";
export type WebsiteSetup = {
  templateLibrary?: import("@repo/contracts").TemplateLibrary;
  pageTemplates?: Partial<
    Record<PageFormat | `${PageFormat}:${string}`, PageTemplate>
  >;
  rankCadence?: Record<string, "weekly" | "daily">;
  qualification?: Qualification;
  repository?: SetupRepository;
  ownerPages?: import("./owner-pages").OwnerPages;
  publishing?: {
    id: string;
    source: string;
    mode: "request" | "merge";
    merges?: {
      ideaId: string;
      runId?: string;
      publicationId?: string;
      spent?: boolean;
    }[];
  };
  repositoryReview?: RepositoryReview;
  githubJob?: string;
  retryPublicationAfter?: string;
  reconnect?: string;
  editorial?: Omit<
    SetupPreferences,
    "company" | "description" | "country" | "language" | "timeZone"
  >;
  age?: { registeredAt: string | null; archivedAt: string | null };
  search?: { linkId: string; date: string };
  inspection?: string;
  inspectionFailed?: boolean;
  launch?: Omit<SetupLaunch, "research"> & {
    revision: string;
    automation?: import("@repo/contracts").LaunchAutomation;
    monitoringDigest?: string;
    researchAuthorization?: string;
  };
};
