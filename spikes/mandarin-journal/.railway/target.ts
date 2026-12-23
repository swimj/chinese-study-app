// Edit only in the operator checkout. Bootstrap is for an empty environment only.
export type Profile = 'bootstrap' | 'trial' | 'standard';
// Leave unset for bootstrap. Then copy the existing volume capacity in MB.
export const volumeSizeMB: number | undefined = undefined;
export const profile: Profile = 'standard';
export const domain = 'journal.invalid';
// Both application profiles use one tested image pinned by SHA-256 digest.
export const appImage: string = '';
