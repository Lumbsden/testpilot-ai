export type GenerationProfileId = 'fast' | 'balanced' | 'exhaustive';
export interface GenerationProfile {
  readonly id: GenerationProfileId;
  readonly label: string;
  readonly model: string;
  readonly description: string;
  readonly recovery: 'none' | 'batch' | 'individual';
}
export const generationProfiles: readonly GenerationProfile[];
export function findGenerationProfile(id: unknown): GenerationProfile | undefined;
export function resolveProfileChoice(saved: unknown): GenerationProfileId | 'configured';
