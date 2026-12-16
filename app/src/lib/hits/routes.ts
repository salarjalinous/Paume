import type { Href } from 'expo-router';

/** The planner, a modal. Without a court it starts with a court picker (Home's entry). */
export const planHitHref = (courtId?: string | null): Href =>
  ({ pathname: '/hit/plan', params: courtId ? { courtId } : {} }) as unknown as Href;

/** A hit's own screen, the same path as its link (https://playpaume.com/h/<code>). */
export const hitHref = (code: string): Href => ({ pathname: '/h/[code]', params: { code } }) as unknown as Href;
