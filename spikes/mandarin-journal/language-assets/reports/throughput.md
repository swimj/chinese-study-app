# First 20 catalog batches and concurrent lex throughput

On December 1 the coordinator started at 18:44:21 UTC with two low-reasoning lex workers and one medium-reasoning catalog worker. All used local Codex agents. The coordinator handled the deterministic merge and reviewed samples directly or verified the other lex worker's peer decisions. The first lex inputs were frozen at 18:45:50. The first catalog claim was recorded at 18:48:37.

At 19:05:42 UTC the ledger contained 222 accepted lex shards (56,832 forms) and 20 accepted catalog jobs (640 requested forms, 640 readings, 1,055 senses, 13 fully held forms). These are distinct inputs. They include successful retries once. The early drafts still depend on final cut membership and alias reconciliation.

| Work | Elapsed worker allocation | Accepted forms per occupied worker-hour | Observed pool throughput |
| --- | ---: | ---: | ---: |
| Lex, two workers from input freeze | 2 × 19m 52s | 85,800 | 171,600 forms/hour |
| Draft catalog, one worker from first claim | 17m 05s | 2,248 | 2,248 forms/hour |

These wall-clock intervals include queue, sampling and retry time. The lex figure uses the input freeze as a proxy for dispatch. At this checkpoint 139,893 lex candidates remained, or about 49 minutes at the observed pool rate. The extra within-A priority review began after the 20th catalog job. It uses the catalog slot temporarily while first-pass lex continues. If a cut earns release, 30,000 spellings at the observed draft rate across all three workers would take about 4.4 hours of drafting before crediting reusable forms. Alias and stable-ID reconciliation, compilation and offline measurement are additional.
