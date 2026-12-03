export type PublicationEvidenceKind = 'checks' | 'reviews';
interface Page {
  revision: string;
  observedAt: string;
  page: number;
  more: boolean;
}
export type PublicationEvidence =
  | (Page & {
      kind: 'checks';
      items: { id: number; name: string; status: string; conclusion: string | null; completedAt: string | null }[];
    })
  | (Page & {
      kind: 'reviews';
      otherRevisions: number;
      items: { id: number; reviewer: string | null; state: string; submittedAt: string | null }[];
    });
