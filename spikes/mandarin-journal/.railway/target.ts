import { readFileSync } from 'node:fs';

export type Profile = 'bootstrap' | 'trial' | 'standard';

// Opt in only for manual provisioning. Tests and builds never read a live target.
// The updater calls definitionFor with the release it verified, including when
// going back to a revision with the old, placeholder target.ts.
const path = process.env.JOURNAL_RAILWAY_TARGET;
const target = path ? JSON.parse(readFileSync(path, 'utf8')) : {};
export const profile: Profile = target.profile ?? 'standard';
export const volumeSizeMB: number | undefined = target.volumeSizeMB;
export const domain: string = target.domain ?? 'journal.invalid';
export const appImage: string = target.appImage ?? '';
