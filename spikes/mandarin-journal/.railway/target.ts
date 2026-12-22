// Edit only in the operator checkout. Bootstrap is for an empty environment only.
export type Profile = 'bootstrap' | 'trial' | 'standard';
export const profile: Profile = 'standard';
export const domain = 'journal.invalid';
// Only standard permits an empty image for unarchived development from main.
export const appImage: string = '';
