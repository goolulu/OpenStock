# Research V4 blind public-data validation (2026-12-30)

Two independent public ticker-only Codex App Server runs with cutoff 2026-12-29; no target event names supplied in prompts, no user data, no production database reads/writes, no orders. Same underlying gpt-6.3-astra. Each main turn and recall used real public web tool events. The earlier AMAT V3 comparator (17 verified regular web sources, 73 web calls) omitted S.6088. Initial V4 provider rejected a stacked regex emitting unsupported strict-schema allOf; fixed before the two measured complete runs. The generic prompts did not specify the expected events; a general first-reference anchor instruction was added after observed recall evidence gaps. Raw outputs were revalidated locally using the final deterministic validator; exact reconciliation schema then ran once against the validated candidate pools. No claims of deterministic model recall/semantic completeness.

| Metric | AMAT | PRAX |
|---|---:|---:|
| Main latency | 618.8s | 524.5s |
| Main actual web calls | 117 | 98 |
| Actual query receipts | 61 / 61 search | 38 / 38 search |
| Main opened URLs | 41 | 32 |
| Accepted ordinary web sources | 18 | 17 |
| Grounded main claims | 46 | 44 |
| Main raw / accepted unique critical sources | 12 / 12 | 12 / 12 |
| Main retained material events | 16 | 12 |
| Independent recall latency | 331.3s | 283.4s |
| Recall actual web calls | 46 | 51 |
| Recall unique opened URLs | 2 | 4 |
| Recall raw / accepted unique critical sources | 12 / 3 | 12 / 6 |
| Recall rejected input sources (unopened/unverified) | 9 | 6 |
| Cross-stage duplicate critical sources | 2 | 3 |
| Recall public MCP calls | 0 | 0 |
| Novel verified candidates | 4 | 2 |
| Merged event registry | 20 | 14 |
| Merged dedup critical sources | 13 | 15 |
| Verified coverage rows found | 6 / 11 | 10 / 11 |
| Rejected recall candidates | 6 | 1 |
| Reconciliation | 21.9s; 8 grounded claims | 22.1s; 4 grounded claims + 1 explicit unknown caveat |
| Final overall coverage | partial | partial |

## Observed discoveries

- **AMAT:** independently surfaced S.6088 enrolled version (December22) and President public statement (December27), not verified enacted/effective at cutoff; conditional 90/120/150-day triggers retained with unknown base date. Also independently connected FY26 China revenue $9.330B / 27% to possible equipment/servicing licensing exposure, explicitly not all revenue subject to restriction. Main thesis included the target material law in existing risk chapter citing W13/W14. Sources: [official enrolled bill](https://www.govinfo.gov/app/details/BILLS-119s6088enr), [official text](https://www.govinfo.gov/content/pkg/BILLS-119s6088enr/html/BILLS-119s6088enr.htm), [SEC 10-K](https://www.sec.gov/Archives/edgar/data/6951/000162828026078645/amat-20261025.htm). Independent recall validated four incremental candidates: BIS in-transit cutoff, BIS comment deadline, investment tax credits and Singapore minimum-tax timing. Six other candidates lack required anchor/date evidence; not promoted. In particular, the substantive backside power-delivery technology restriction (FR Doc. 2026-25447) was NOT accepted as an event: although its original document was opened, the event declared an unopened first source. Only its separately correctly anchored cutoff and comment deadline were accepted. This is a meaningful coverage omission.
- **PRAX:** independently surfaced relutrigine CRL December14, issuer first disclosure December15, FDA public release December18; no approval asserted. Ulixacaltamide January29 2027 PDUFA target not guaranteed approval. EMERALD Q1 2027 qualitative timing retained without inventing a date. Sources: [issuer release](https://investor.praxismedicines.com/news-releases/news-release-details/praxis-precision-medicines-provides-regulatory-and-clinical), [FDA letter](https://download.open.fda.gov/crl/CRL_NDA221226_20261214.pdf), [SEC 8-K](https://www.sec.gov/Archives/edgar/data/1689548/000168954826000099/prax-20261215.htm), [SEC supplemental 8-K](https://www.sec.gov/Archives/edgar/data/1689548/000168954826000101/prax-20261221.htm). Recall identified Lundbeck broad DEE phase3 positive results and Q1 confirmatory readout, with [actual opened official Nasdaq disclosure](https://view.news.eu.nasdaq.com/view?id=b0559ea4141436a477935e13eab86b290&lang=en) and [opened secondary corroboration](https://nordiclifescience.org/lundbecks-bexicaserin-succeeds-in-phase-iii-epilepsy-trial/). Exact already-verified prior SEC URL/date was reused as context, not claimed as reread. Specifically, recall R2 mapped to new critical merged R13 from ordinary main W5; recall R1/R3/R8 mapped to existing main R1/R5/R7, respectively; fresh Nasdaq and secondary opened sources mapped to merged R14/R15. Thus 12+6−3=15 unique critical sources. AMAT recall R1/R11 mapped to existing main R1/R7; fresh FR Doc. R4 mapped to merged R13: 12+3−2=13. These are actual source arrays after URL/date/document dedup, not counts of source references or web calls. Cala device nationwide-launch candidate lacked the actual primary open receipt and remained rejected. The exact reconciliation's explicit unknown caveat was retained as unknown, not used to satisfy grounded candidate/source coverage.

## What was improved from observed behavior

Actual app-server support for query receipts was established in these cases; many search actions did not open an original source. This is why both final coverage statuses remain partial, regardless of useful discovered target facts. A found event may be associated with multiple category windows when structural evidence/date/query receipts match, but the system cannot guarantee semantics. Effective date can be known while occurrence date remains unknown; qualitative quarter milestones are retained with timing-unverified flag. Main and recall source caps remain separate; prior verified URL/date with preserved original finding can support extra background only, while a new candidate requires current actual first-source anchor. A subsequent deterministic replay with per-row unique negative query requirements and historical relevance by disclosure/occurrence/effective date retained the original accepted source/event counts and found-row counts; both reports still partial. No target-keyword rules, no production retry loop, no extra recall when candidate rejection occurs; no fabricated facts or dates. The smoke compared public model outputs, not actual writing of a user research record. Worker persistence/recovery and UI were tested using fixtures.
