// PLNRAPP-935: the answer of GET /api/v1/radar (modules/radar/api/feed.ts)
export type RadarKind =
  'stale' | 'overdue' | 'blocking' | 'milestone' | 'overload' | 'reopens' | 'tone';
export interface RadarSignal {
  key: string;
  kind: RadarKind;
  projectId: string;
  taskId: string | null;
  userId: string | null;
  facts: Record<string, string | number | boolean | string[] | null>;
  fingerprint: string;
  why: string;
}
export interface RadarFeed {
  generatedAt: string;
  today: string;
  hidden: number;
  projects: {
    id: string;
    name: string;
    key: string;
    canConfigure: boolean;
    notify: boolean;
    signals: RadarSignal[];
  }[];
}
