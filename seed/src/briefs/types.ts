/** Shapes for the "Word on the court" research run (docs/specs/court-briefs.md). */

export type SourceKind = 'parks' | 'venue' | 'news' | 'forum' | 'paume';

/** One link a brief was written from, as stored in court_briefs.sources. */
export type BriefSource = {
  url: string;
  title: string;
  site: string;
  kind: SourceKind;
  published_on?: string;
};

export type BriefState = 'published' | 'thin' | 'held';

export type CatalogLead = { name: string; url: string };

/** A court as the run sees it: catalog facts plus Paume counts, never any user. */
export type CourtForBrief = {
  id: string;
  name: string;
  /** The venue the court belongs to, if any: its name never counts as a person. */
  venueName?: string | null;
  borough: string | null;
  address: string | null;
  /** The court's own pin, to tell apart courts with generic names. Never a player's location. */
  latitude: number | null;
  longitude: number | null;
  operator: string | null;
  access: string;
  status: string;
  surfaces: string[];
  indoor: boolean | null;
  websiteUrl: string | null;
  curated: boolean;
  paumeRatings: number;
  checkins90d: number;
  checkins30d: number;
  lastBrief: { researchedOn: string; sourceCount: number; urls: string[]; held?: boolean } | null;
};

/** What the model hands back through the submit_brief tool, before any checks. */
export type ModelBrief = {
  summary: string;
  sources: Array<{ url: string; title: string; site: string; kind: string; published_on: string | null }>;
  catalog_leads: CatalogLead[];
};

/** A brief ready to write, after the run's checks. */
export type CheckedBrief = {
  state: BriefState;
  summary: string;
  sources: BriefSource[];
  catalogLeads: CatalogLead[];
  problems: string[];
};

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  costUsd: number;
};
