import { assess } from './status.ts';

// The former commands check prototype-only tables. A green status or
// successful opening would be misleading even on an empty database.
if (process.argv[2] === 'status') console.log(JSON.stringify(assess('', 'unknown')));
console.error('Recovery for the previous Journal schema is unavailable. See hosted/RECOVERY.md.');
process.exitCode = 1;
