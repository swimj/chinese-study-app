import { lstatSync, readFileSync } from 'node:fs';
import { z } from 'zod';

export type Profile = 'bootstrap' | 'trial' | 'standard';

// Only manual provisioning opts in. The updater calls definitionFor directly,
// including when going back to a revision with the old placeholder target.ts.
function provisioningTarget(path?: string) {
  if (!path) return;
  try {
    const file = lstatSync(path);
    if (file.isFile() && file.nlink === 1 && file.uid === process.getuid!() && (file.mode & 0o777) === 0o600) {
      return z.object({
        profile: z.enum(['bootstrap', 'trial', 'standard']), volumeSizeMB: z.int().positive().optional(),
        domain: z.string().optional(), appImage: z.string().optional(),
      }).parse(JSON.parse(readFileSync(path, 'utf8')));
    }
  } catch { /* JSON diagnostics can include private file contents. */ }
  throw new Error('Check the private Railway target JSON and its owner-only permissions (0600).');
}

const target = provisioningTarget(process.env.JOURNAL_RAILWAY_TARGET);
export const profile: Profile = target?.profile ?? 'standard';
export const volumeSizeMB = target?.volumeSizeMB;
export const domain = target?.domain ?? 'journal.invalid';
export const appImage = target?.appImage ?? '';
