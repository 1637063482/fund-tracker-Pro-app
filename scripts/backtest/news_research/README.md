# News-event research layer

This directory defines the evidence contract before production news retrieval is redesigned.

## Event requirements

Every event must retain:

- source URL;
- publication, first-seen, and expiry timestamps with timezones;
- source tier (`primary`, `professional`, or `context`);
- semantic event cluster and taxonomy;
- affected factors, evidence confidence, and a stated impact rationale.

## Eligibility

- A valid primary-source event may be used as auxiliary LLM evidence.
- A professional-source event needs two independent source domains in the same event cluster.
- Contextual commentary never changes a market-risk permission by itself.
- Events do not become numerical factor scores until an archival, point-in-time event history and shadow validation show incremental value.

## Verification

```powershell
python -m unittest scripts.backtest.news_research.test_event_contract
```
